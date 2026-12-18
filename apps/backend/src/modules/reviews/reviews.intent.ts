import { z } from 'zod';
import axios from 'axios';
import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';
import { env } from '../../config/env.js';
import { agentService } from '../agent/agent.service.js';

export interface AnalyzedReviewFeedback {
  sentiment: 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL';
  score: number | null;
  summary: string;
  source: 'rules' | 'ai';
}

const AiSentimentSchema = z.object({
  sentiment: z.enum(['POSITIVE', 'NEGATIVE', 'NEUTRAL']),
  score: z.number().int().min(1).max(5).nullable().optional(),
  summary: z.string(),
});

function normalize(text: string): string {
  return (text || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function detectReviewFeedbackByRules(text: string): AnalyzedReviewFeedback | null {
  const clean = (text || '').trim();
  const norm = normalize(clean);
  if (!norm) return null;

  // Note explicite 1 à 5 ou "4/5", "5 étoiles"
  const scoreMatch = norm.match(/^(?:note\s*:?\s*)?([1-5])(?:\s*\/\s*5|\s*etoiles?)?[.!\s]*$/);
  if (scoreMatch) {
    const score = parseInt(scoreMatch[1], 10);
    return {
      sentiment: score >= 4 ? 'POSITIVE' : 'NEGATIVE',
      score,
      summary: `Note attribuée : ${score}/5`,
      source: 'rules',
    };
  }

  // Négatif clair
  if (
    /\b(decu|mauvais|nul|horrible|catastrophe|probleme|retard|arnaque|pas\s*satisfait|pas\s*content|mecontent|lent|cher|pire|inacceptable|bloque)\b/.test(
      norm
    )
  ) {
    return {
      sentiment: 'NEGATIVE',
      score: 2,
      summary: `Retour insatisfait : "${clean.slice(0, 120)}"`,
      source: 'rules',
    };
  }

  // Positif clair (sans négation devant)
  if (
    !/\b(pas|jamais|aucun|rien|moins)\b/.test(norm) &&
    /\b(super|parfait|excellent|top|genial|tres\s*bien|tres\s*bon|satisfait|content|rapide|pro|nickel|bravo|merci\s*beaucoup|au\s*top|impeccable|5\/5|4\/5)\b/.test(
      norm
    )
  ) {
    return {
      sentiment: 'POSITIVE',
      score: 5,
      summary: `Retour positif : "${clean.slice(0, 120)}"`,
      source: 'rules',
    };
  }

  return null;
}

async function callAiForSentiment(text: string): Promise<string | null> {
  const prompt = [
    `Analyse la réponse d'un client à qui on a demandé son niveau de satisfaction.`,
    `Message: """${text}"""`,
    `Classe en POSITIVE (satisfait, note >= 4), NEGATIVE (mécontent, réclamation, note <= 3) ou NEUTRAL (hors sujet ou incertain).`,
    `Réponds STRICTEMENT en JSON valide: {"sentiment":"POSITIVE|NEGATIVE|NEUTRAL","score":1..5 ou null,"summary":"résumé court"}`,
  ].join('\n');

  if (env.GEMINI_API_KEY && (env.AI_PROVIDER === 'gemini' || (!env.OPENAI_API_KEY && !env.ANTHROPIC_API_KEY))) {
    for (const model of agentService.getCandidateGeminiModels()) {
      try {
        const resp = await axios.post(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${env.GEMINI_API_KEY}`,
          {
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
          },
          { timeout: 6000 }
        );
        const raw = resp.data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (raw) return raw;
      } catch {
        // Modèle suivant
      }
    }
  }

  if (env.OPENAI_API_KEY) {
    try {
      const openai = new OpenAI({ apiKey: env.OPENAI_API_KEY });
      const res = await openai.chat.completions.create({
        model: env.OPENAI_MODEL || 'gpt-4o-mini',
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: prompt }],
      });
      if (res.choices?.[0]?.message?.content) return res.choices[0].message.content;
    } catch {
      // Ignorer
    }
  }

  if (env.ANTHROPIC_API_KEY) {
    try {
      const anthropic = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
      const res = await anthropic.messages.create({
        model: env.ANTHROPIC_MODEL || 'claude-3-5-haiku-20241022',
        max_tokens: 200,
        temperature: 0.1,
        messages: [{ role: 'user', content: prompt }],
      });
      const block: any = res.content?.[0];
      if (block?.text) return block.text;
    } catch {
      // Ignorer
    }
  }

  return null;
}

export async function analyzeReviewFeedback(text: string): Promise<AnalyzedReviewFeedback> {
  const byRules = detectReviewFeedbackByRules(text);
  if (byRules) return byRules;

  if (env.GEMINI_API_KEY || env.OPENAI_API_KEY || env.ANTHROPIC_API_KEY) {
    const raw = await callAiForSentiment(text);
    if (raw) {
      try {
        const cleaned = raw.replace(/```json|```/g, '').trim();
        const parsed = AiSentimentSchema.safeParse(JSON.parse(cleaned));
        if (parsed.success) {
          return {
            sentiment: parsed.data.sentiment,
            score: parsed.data.score ?? null,
            summary: parsed.data.summary,
            source: 'ai',
          };
        }
      } catch {
        // Ignorer
      }
    }
  }

  return {
    sentiment: 'NEUTRAL',
    score: null,
    summary: `Réponse client : "${text.trim().slice(0, 120)}"`,
    source: 'rules',
  };
}
