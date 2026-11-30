import express from "express";
import dotenv from "dotenv";
import { GoogleGenAI } from "@google/genai";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import crypto from 'crypto';

// Custom modular imports
import logger from "./utils/logger.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { createDb } from "./db/client.js";
import { ChangeBus } from "./realtime/events.js";
import { createApiRouter } from "./api.js";
import { authMiddleware, requireAdmin, requirePermission } from "./auth/middleware.js";
import { createFirebaseVerifier } from "./auth/firebase.js";
import { runAutoBackupIfDue } from "./services/backup.js";
import { createAsaasGateway } from "./services/asaas.js";
import { createGoogleOAuth } from "./google/oauth.js";
import { OAUTH_NONCE_COOKIE, createGoogleRouter, readCookie } from "./routes/google.js";
import { FIRST_TEXT_MS, SUPPORT_MODELS, buildSupportPrompt, geminiAttempts, isTransientAiError, supportChatInput, toGeminiContents } from "./support/supportChat.js";

dotenv.config();

// Environment variable validation
const envSchema = z.object({
  // O bundle de produção (dist/server.cjs) já define 'production' se faltar (banner no build).
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(3000),
  // Proxies na frente do Express, para req.ip ser o do cliente. Vercel = 1 (ela sobrescreve o X-Forwarded-For).
  // Valor maior que o real deixa o cliente forjar o IP e fugir do rate limit.
  TRUST_PROXY: z.coerce.number().int().min(0).default(1),
  // Opcional: sem a chave o servidor sobe e as rotas de IA respondem 500.
  GEMINI_API_KEY: z.string().optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GOOGLE_REDIRECT_URI: z.string().optional(),
  APP_URL: z.string().url().default('http://localhost:3000'),
  FRONTEND_URL: z.string().url().default('http://localhost:3000'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  FIREBASE_PROJECT_ID: z.string().min(1, 'FIREBASE_PROJECT_ID is required'),
  /** Vercel Cron manda "Authorization: Bearer <CRON_SECRET>" no backup diário. */
  CRON_SECRET: z.string().optional(),
  BOOTSTRAP_ADMIN_EMAILS: z.string().default(''),
});

const envResult = envSchema.safeParse(process.env);
if (!envResult.success) {
  logger.error(envResult.error.format(), "Environment variable validation failed");
  throw new Error('Variáveis de ambiente inválidas (veja o log acima).');
}
export const env = envResult.data;

export const db = createDb(env.DATABASE_URL);
export const bus = new ChangeBus();
const verifier = createFirebaseVerifier(env.FIREBASE_PROJECT_ID);
const bootstrapAdmins = env.BOOTSTRAP_ADMIN_EMAILS.split(',');
// Rotas legadas fora do /api/v1 (Gemini) também exigem login.
const requireLogin = [authMiddleware({ db, verifier, bootstrapAdmins }), requirePermission()];

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || "",
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    }
  }
});

// Modelos e parâmetros fixos no servidor: o cliente não escolhe modelo caro nem ferramentas.
const GEMINI_TEXT_MODELS = ['gemini-flash-latest', 'gemini-3.5-flash'] as const;
const geminiTextInput = z.object({
  model: z.enum(GEMINI_TEXT_MODELS).default('gemini-flash-latest'),
  contents: z.union([
    z.string().min(1).max(500_000), // resumo do estoque manda todos os produtos
    z.array(z.object({
      role: z.enum(['user', 'model']).optional(),
      parts: z.array(z.object({ text: z.string().max(500_000) })).min(1).max(20),
    })).min(1).max(50),
  ]),
  systemInstruction: z.string().max(20_000).optional(),
  // Só estes campos passam; o resto (tools, safetySettings...) é descartado.
  config: z.object({
    temperature: z.number().min(0).max(2).optional(),
    maxOutputTokens: z.number().int().min(1).max(4096).optional(),
  }).default({}),
});
const geminiImageInput = z.object({
  prompt: z.string().min(1).max(2000),
  config: z.object({
    imageConfig: z.object({ aspectRatio: z.enum(['1:1', '4:3', '3:4', '16:9', '9:16']).default('1:1') }).default({ aspectRatio: '1:1' }),
  }).optional(),
}).transform(({ prompt, config }) => ({ prompt, aspectRatio: config?.imageConfig.aspectRatio ?? '1:1' }));

/**
 * App Express com todas as rotas (/api, /auth). Sem frontend nem listen: o servidor local
 * (server.ts) acrescenta o Vite/estáticos, e na Vercel ele vira a função api/index.ts.
 */
export function createApp() {
  const app = express();
  app.set('trust proxy', env.TRUST_PROXY);

  // CORS: comparação exata de origem (startsWith aceitaria "https://app.com.evil.com").
  const allowedOrigins = new Set([
    ...(env.NODE_ENV === 'production' ? [] : ['http://localhost:3000', 'http://localhost:5173']),
    new URL(env.APP_URL).origin,
    new URL(env.FRONTEND_URL).origin,
  ]);

  // CSP completa fica de fora: o SPA (Vite/Vercel) tem script inline de tema. Aqui só o que não quebra nada.
  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        // Sem useDefaults o helmet exige default-src; aqui ela fica desligada de propósito (ver comentário acima).
        "default-src": helmet.contentSecurityPolicy.dangerouslyDisableDefaultSrc,
        "frame-ancestors": ["'none'"],
        "object-src": ["'none'"],
        "base-uri": ["'self'"],
      },
    },
    // O popup do Google precisa de window.opener para avisar o app.
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  }));

  app.use(cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.has(origin)) {
        callback(null, true);
      } else {
        callback(new Error('Not allowed by CORS'));
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization']
  }));

  // Rate Limiting
  const globalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 1000,
    message: { error: 'Muitas requisições, tente novamente mais tarde' },
    standardHeaders: true,
    legacyHeaders: false
  });

  // Por usuário (roda depois do login): vários usuários atrás do mesmo IP da oficina não se bloqueiam.
  const geminiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 30,
    keyGenerator: (req) => req.user!.id,
    message: { error: 'Limite de requisições ao Gemini excedido. Tente novamente em 1 minuto.' },
    standardHeaders: true,
    legacyHeaders: false
  });

  // Formulário público "solicitar acesso"
  const accessRequestLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 5,
    message: { error: 'Muitas solicitações. Tente novamente mais tarde.', code: 'RATE_LIMITED' },
    standardHeaders: true,
    legacyHeaders: false
  });

  app.use("/api", globalLimiter);
  // Rastreia requisições lentas (> 500 ms) no log estruturado (ignora streams SSE contínuos).
  app.use("/api", (req, res, next) => {
    const start = performance.now();
    res.on("finish", () => {
      if (res.getHeader("Content-Type") === "text/event-stream") return;
      const durationMs = Math.round((performance.now() - start) * 10) / 10;
      if (durationMs > 500) {
        logger.warn({ method: req.method, path: req.originalUrl, status: res.statusCode, durationMs }, "Slow API request (>500ms)");
      }
    });
    next();
  });
  // Imagens em data URL (produtos, categorias, logo) passam do limite padrão de 100kb.
  app.use(express.json({ limit: '2mb' }));

  const APP_URL = env.APP_URL.replace(/\/$/, '');
  const GOOGLE_REDIRECT_URI = env.GOOGLE_REDIRECT_URI || `${APP_URL}/auth/google/callback`;
  logger.info({ appUrl: APP_URL, redirectUri: GOOGLE_REDIRECT_URI, hasClientId: !!env.GOOGLE_CLIENT_ID }, 'Initializing Google OAuth');

  const googleOAuth = createGoogleOAuth({
    db,
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    redirectUri: GOOGLE_REDIRECT_URI,
  });

  // Backup diário pela Vercel Cron (servidor sem processo contínuo para um setInterval).
  app.get("/api/cron/backup", async (req, res, next) => {
    const sent = Buffer.from(req.get('authorization') ?? '');
    const expected = Buffer.from(`Bearer ${env.CRON_SECRET ?? ''}`);
    if (!env.CRON_SECRET || sent.length !== expected.length || !crypto.timingSafeEqual(sent, expected)) {
      return res.status(401).json({ error: 'Não autorizado.', code: 'UNAUTHENTICATED' });
    }
    try {
      res.json({ created: await runAutoBackupIfDue(db) });
    } catch (error) {
      next(error);
    }
  });

  // API v1: Postgres (Neon) + login Firebase.
  app.use("/api/v1", createApiRouter({
    db, bus, verifier, bootstrapAdmins,
    publicLimiter: accessRequestLimiter,
    payments: process.env.ASAAS_API_KEY ? createAsaasGateway(process.env.ASAAS_API_KEY, process.env.ASAAS_ENV ?? 'sandbox') : undefined,
    asaasWebhookToken: process.env.ASAAS_WEBHOOK_TOKEN,
    extra: (r) => r.use(createGoogleRouter(googleOAuth)),
  }));

  // Gemini API Routes
  app.post("/api/gemini/generate", ...requireLogin, geminiLimiter, async (req, res, next) => {
    const parsed = geminiTextInput.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Requisição de IA inválida.', code: 'VALIDATION' });
    const { model, contents, config, systemInstruction } = parsed.data;
    try {
      const attempts = geminiAttempts(model, false);
      for (const [i, attempt] of attempts.entries()) {
        // Sem stream não há 1º texto: o prazo vale para a resposta inteira (2× o do stream).
        const slow = new AbortController();
        const deadline = i < attempts.length - 1 ? setTimeout(() => slow.abort(), 2 * FIRST_TEXT_MS) : undefined;
        try {
          const response = await ai.models.generateContent({
            model: attempt.model,
            contents,
            config: { ...config, systemInstruction, abortSignal: slow.signal }
          });
          return res.json({ text: response.text });
        } catch (error) {
          if (i === attempts.length - 1 || !isTransientAiError(error)) throw error;
          logger.warn({ model: attempt.model, err: (error as Error).message?.slice(0, 200) }, "Gemini: usando reserva");
        } finally {
          clearTimeout(deadline);
        }
      }
    } catch (error: any) {
      const isQuotaError = error.message?.includes("429") || error.message?.includes("RESOURCE_EXHAUSTED");
      if (isQuotaError) {
        return res.status(429).json({ 
          error: "Limite de cota do Gemini excedido. Por favor, tente novamente em alguns instantes.",
          code: "RESOURCE_EXHAUSTED"
        });
      }
      next(error);
    }
  });

  app.post("/api/gemini/chat-stream", ...requireLogin, geminiLimiter, async (req, res) => {
    const parsed = geminiTextInput.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Requisição de IA inválida.', code: 'VALIDATION' });
    const { model, contents, config, systemInstruction } = parsed.data;

    // Sem chave a chamada falharia no meio do stream; responde antes com erro claro.
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: "GEMINI_API_KEY não configurada no servidor." });
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    const timeout = setTimeout(() => {
      res.write(`data: ${JSON.stringify({ error: "Interrupção por timeout (30s)" })}\n\n`);
      res.end();
    }, 30000);

    try {
      // Com cota da busca esgotada ou modelo sobrecarregado, responde sem busca pelo modelo reserva.
      const attempts = geminiAttempts(model, true);
      let wroteText = false;
      for (const [i, attempt] of attempts.entries()) {
        // Modelo que não começa a responder no prazo é cancelado (exceto a última tentativa).
        const slow = new AbortController();
        const deadline = i < attempts.length - 1 ? setTimeout(() => slow.abort(), FIRST_TEXT_MS) : undefined;
        try {
          const stream = await ai.models.generateContentStream({
            model: attempt.model,
            contents: typeof contents === 'string' ? [{ role: 'user', parts: [{ text: contents }] }] : contents,
            config: {
              ...config,
              systemInstruction,
              tools: attempt.search ? [{ googleSearch: {} }] : undefined,
              abortSignal: slow.signal,
            }
          });
          for await (const chunk of stream) {
            if (res.writableEnded) break;
            if (chunk.text) { wroteText = true; clearTimeout(deadline); }
            res.write(`data: ${JSON.stringify({
              text: chunk.text,
              groundingMetadata: chunk.candidates?.[0]?.groundingMetadata
            })}\n\n`);
          }
          break;
        } catch (error) {
          // Só troca se nada foi enviado ainda; senão a resposta sairia duplicada.
          if (wroteText || i === attempts.length - 1 || !isTransientAiError(error)) throw error;
          logger.warn({ model: attempt.model, search: attempt.search, err: (error as Error).message?.slice(0, 200) }, "Gemini: usando reserva");
        } finally {
          clearTimeout(deadline);
        }
      }
      if (!res.writableEnded) {
        res.write('data: [DONE]\n\n');
        res.end();
      }
    } catch (error: any) {
      logger.error(error, "Gemini stream error");
      const isQuotaError = error.message?.includes("429") || error.message?.includes("RESOURCE_EXHAUSTED");
      const errorMessage = isQuotaError
        ? "Limite de cota atingido. Tente novamente mais tarde."
        : "Erro ao consultar a IA. Tente novamente.";
      
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify({ error: errorMessage })}\n\n`);
        res.end();
      }
    } finally {
      clearTimeout(timeout);
    }
  });

  // Chat de suporte (Ana): roteiro e base de conhecimento ficam aqui, não vêm do navegador. Sem busca na web.
  app.post("/api/support/chat", ...requireLogin, geminiLimiter, async (req, res) => {
    const parsed = supportChatInput.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Mensagem inválida.', code: 'VALIDATION' });
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: "A assistente está indisponível no momento (IA não configurada)." });
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    const timeout = setTimeout(() => {
      res.write(`data: ${JSON.stringify({ error: "A resposta demorou demais. Tente de novo." })}\n\n`);
      res.end();
    }, 30000);

    const request = {
      contents: toGeminiContents(parsed.data.messages),
      config: {
        systemInstruction: buildSupportPrompt({ userName: req.user!.name, role: req.user!.role, screen: parsed.data.screen }),
        temperature: 0.7,
        maxOutputTokens: 900,
      },
    };
    let wroteText = false;
    try {
      for (const [i, model] of SUPPORT_MODELS.entries()) {
        const slow = new AbortController();
        const deadline = i < SUPPORT_MODELS.length - 1 ? setTimeout(() => slow.abort(), FIRST_TEXT_MS) : undefined;
        try {
          const stream = await ai.models.generateContentStream({ model, ...request, config: { ...request.config, abortSignal: slow.signal } });
          for await (const chunk of stream) {
            if (res.writableEnded) break;
            if (chunk.text) { wroteText = true; clearTimeout(deadline); res.write(`data: ${JSON.stringify({ text: chunk.text })}\n\n`); }
          }
          break;
        } catch (error) {
          // Só troca de modelo se nada foi enviado ainda; senão a resposta sairia duplicada.
          const canFallback = !wroteText && i < SUPPORT_MODELS.length - 1 && isTransientAiError(error);
          if (!canFallback) throw error;
          logger.warn({ model, err: (error as Error).message?.slice(0, 200) }, "Support chat: modelo sobrecarregado, usando reserva");
        } finally {
          clearTimeout(deadline);
        }
      }
      if (!res.writableEnded) {
        res.write('data: [DONE]\n\n');
        res.end();
      }
    } catch (error: any) {
      logger.error(error, "Support chat error");
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify({ error: isTransientAiError(error) ? "Estou recebendo muitas perguntas agora. Tenta de novo em um minutinho?" : "Não consegui responder agora. Tente de novo em instantes." })}\n\n`);
        res.end();
      }
    } finally {
      clearTimeout(timeout);
    }
  });

  app.post("/api/gemini/generate-image", ...requireLogin, geminiLimiter, async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({ error: "GEMINI_API_KEY not configured" });
    }
    const parsed = geminiImageInput.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Requisição de IA inválida.', code: 'VALIDATION' });
    const { prompt, aspectRatio } = parsed.data;
    try {
      const response = await ai.models.generateContent({
        model: "gemini-2.5-flash-image",
        contents: [{ text: prompt }],
        config: { imageConfig: { aspectRatio, imageSize: "1K" } }
      });
      
      let imagePart = null;
      let textPart = "";
      
      if (response.candidates?.[0]?.content?.parts) {
        for (const part of response.candidates[0].content.parts) {
          if (part.inlineData) {
            imagePart = part.inlineData;
            break;
          }
          if (part.text) {
            textPart += part.text;
          }
        }
      }
      
      res.json({ image: imagePart, text: textPart });
    } catch (error: any) {
      logger.error(error, "Gemini image error");
      const isQuotaError = error.message?.includes("429") || error.message?.includes("RESOURCE_EXHAUSTED");
      const isKeyError = error.message?.includes("403") || error.message?.includes("400") || error.message?.includes("API_KEY_INVALID") || error.message?.includes("PERMISSION_DENIED");
      
      let message = "Erro ao gerar a imagem. Tente novamente.";
      if (isQuotaError) message = "Limite de cota atingido para geração de imagens.";
      if (isKeyError) message = "Chave de API sem permissão para geração de imagens.";

      res.status(500).json({ error: message });
    }
  });

  // Callback do Google (popup). O state assinado diz de qual usuário são os tokens;
  // eles ficam no banco e a página só avisa a janela do app que a conexão terminou.
  app.get("/auth/google/callback", async (req, res) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const oauthNonce = readCookie(req.headers.cookie, OAUTH_NONCE_COOKIE);
    let ok = false;
    if (code && state) {
      try {
        await googleOAuth.handleCallback(code, state, oauthNonce);
        ok = true;
      } catch (error) {
        logger.warn({ err: error instanceof Error ? error.message : error }, 'Google OAuth callback failed');
      }
    }
    // Cookie da versão antiga (tokens no navegador).
    res.clearCookie("google_tokens", { httpOnly: true, secure: true, sameSite: "none" });
    res.clearCookie(OAUTH_NONCE_COOKIE, { path: '/auth/google' });

    const nonce = crypto.randomBytes(16).toString('base64');
    // Serializa para dentro de <script> sem permitir fechar a tag (XSS).
    const inlineJson = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');
    const message = ok
      ? { type: 'OAUTH_AUTH_SUCCESS', provider: 'google' }
      : { type: 'OAUTH_AUTH_FAILED', error: 'Não foi possível conectar a conta Google.' };

    res.set({
      'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'`,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    });
    res.status(ok ? 200 : 400).send(`<!DOCTYPE html>
<html lang="pt-BR">
  <head><meta charset="UTF-8"><title>Autenticação LocAgora Mecânica</title></head>
  <body>
    <p style="font-family: sans-serif; text-align: center; margin-top: 50px;">${ok ? 'Conta Google conectada! Fechando janela...' : 'Não foi possível conectar a conta Google. Feche esta janela e tente novamente.'}</p>
    <script nonce="${nonce}">
      if (window.opener) window.opener.postMessage(${inlineJson(message)}, ${inlineJson(new URL(env.FRONTEND_URL).origin)});
      setTimeout(function () { window.opener ? window.close() : (window.location.href = '/'); }, ${ok ? 1000 : 4000});
    </script>
  </body>
</html>`);
  });

  // Rota de API inexistente: 404 em JSON, não o index.html do SPA.
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: 'Rota não encontrada.', code: 'NOT_FOUND' });
  });

  app.use(errorHandler);
  return app;
}
