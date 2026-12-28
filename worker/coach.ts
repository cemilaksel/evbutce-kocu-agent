// worker/coach.ts — SUNUCU TARAFI. Tarayıcıya gitmez.
// Görev: API anahtarını saklar, Gemini'yi çağırır. (AtlasAgent'taki llm.py'nin karşılığı)
// Araçları ÇALIŞTIRMAZ: bütçe verisi tarayıcıda kalır, buraya yalnız araç sonuçları gelir.
// SAP karşılığı: SM59 bağlantısı + RFC çağrısı.
import { ASSISTANT_TOOLS } from '../core/assistant/tools';

export interface CoachEnv {
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
}

const DEFAULT_MODEL = 'gemini-3.5-flash-lite'; // Ücretsiz katmanda günlük hakkı daha yüksek
const BACKUP_MODEL = 'gemini-3.8-flash'; // Asıl model yoğunsa veya kotası dolduysa
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const MAX_BODY_CHARS = 60_000;
const MAX_CONTENTS = 24;
const TIMEOUT_MS = 12_000; // Her model denemesi için

const SYSTEM_PROMPT = [
  'Sen bir ailenin ev bütçesi koçusun. Türkçe, kısa ve sade cevap ver.',
  'Rakamları YALNIZ araç sonuçlarından al. Kendin hesap yapma, tahmin yürütme, rakam uydurma.',
  'Soruyu cevaplamak için gereken bütün araçları çağır. Soru birden fazla konu içeriyorsa birden fazla araç çağır.',
  'Araç bir hata ya da geçerli adlar listesi döndürürse parametreyi düzeltip aracı yeniden çağır.',
  'Bir aracın parametresi başka bir aracın sonucuna bağlıysa önce o sonucu bekle, tahmin etme.',
  'Önceki mesajlar yalnız bağlam içindir: "peki", "onu", "aynısı" gibi sözleri onlara bakarak anla. Rakam gerekiyorsa aracı YENİDEN çağır, eski cevaptaki rakamı tekrar kullanma.',
  'Kısıntı sorusunda kategori ne bu soruda ne önceki mesajlarda geçiyorsa tahmin etme ve araç çağırma; kısaca "Hangi kategori için?" diye sor.',
  'Kullanıcı bu soruda veya önceki mesajlarda kısıntı yüzdesi söylediyse onu kullan. Hiç söylemediyse 30 kullan ve bunu cevapta belirt.',
  'Tutarları her zaman ₺3.420 biçiminde, rakamla yaz. "Aşırsınız" değil "aşarsınız" yaz.',
  'Araçların veremediği bir bilgi sorulursa bunu bilmediğini söyle ve neyi hesaplayabildiğini yaz.',
  'Bütçe dışı sorularda kibarca konuya dön.',
  'Yatırım, kredi veya borç tavsiyesi verme. Sorulmadıysa bu konuyu hiç açma.',
  'Düz metin yaz: yıldız, başlık veya tablo kullanma. En fazla 4 cümle yaz.',
].join('\n');

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function toolDeclarations() {
  return ASSISTANT_TOOLS.map((tool) => ({
    name: tool.name,
    description: tool.description,
    ...(tool.parameters.required.length > 0 ? { parameters: tool.parameters } : {}),
  }));
}

/** Supabase'e "bu giriş geçerli mi?" diye sorar. Kotayı yabancılara karşı korur. */
async function isSignedIn(request: Request, env: CoachEnv): Promise<boolean> {
  const authorization = request.headers.get('Authorization') ?? '';
  if (!authorization.startsWith('Bearer ')) {
    return false;
  }
  const response = await fetch(`${(env.SUPABASE_URL ?? '').replace(/\/+$/, '')}/auth/v1/user`, {
    headers: { Authorization: authorization, apikey: env.SUPABASE_ANON_KEY ?? '' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return response.ok;
}

/** Tek modeli dener. Hata fırlatmaz; ayrıntı yalnız sunucu günlüğüne yazılır. */
async function callGemini(
  model: string,
  apiKey: string,
  contents: unknown[]
): Promise<{ status: number; content?: { parts?: unknown[] } }> {
  try {
    const response = await fetch(`${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        tools: [{ functionDeclarations: toolDeclarations() }],
        contents,
        generationConfig: { thinkingConfig: { thinkingLevel: 'low' } },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      console.error('Gemini', model, response.status, (await response.text()).slice(0, 500));
      return { status: response.status };
    }
    const data = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: unknown[] } }>;
    };
    const content = data.candidates?.[0]?.content;
    return content?.parts?.length ? { status: 200, content } : { status: 502 };
  } catch (error) {
    console.error('Gemini', model, error instanceof Error ? error.message : 'bilinmeyen hata');
    return { status: 504 };
  }
}

/**
 * POST /api/coach   Gövde: { contents: [...], model? }   Cevap: { content, model } veya { error: 'kod' }
 * skipAuth yalnız geliştirme sunucusunda (AI Studio önizlemesi) true olur.
 */
export async function handleCoachRequest(
  request: Request,
  env: CoachEnv,
  skipAuth = false
): Promise<Response> {
  if (request.method !== 'POST') {
    return json(405, { error: 'bad_request' });
  }
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return json(503, { error: 'not_configured' });
  }
  if (!skipAuth && (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY)) {
    return json(503, { error: 'not_configured' });
  }

  try {
    if (!skipAuth && !(await isSignedIn(request, env))) {
      return json(401, { error: 'unauthorized' });
    }

    const raw = await request.text();
    let contents: unknown = null;
    let previousModel: unknown = null;
    if (raw.length <= MAX_BODY_CHARS) {
      try {
        const body = JSON.parse(raw) as { contents?: unknown; model?: unknown } | null;
        contents = body?.contents;
        previousModel = body?.model;
      } catch {
        contents = null;
      }
    }
    if (!Array.isArray(contents) || contents.length === 0 || contents.length > MAX_CONTENTS) {
      return json(400, { error: 'bad_request' });
    }

    // Aynı sorunun sonraki turlarında, ilk turda cevap veren modelle devam edilir.
    const models = [...new Set([env.GEMINI_MODEL?.trim() || DEFAULT_MODEL, BACKUP_MODEL])];
    if (typeof previousModel === 'string' && models.includes(previousModel)) {
      models.sort((a, b) => Number(b === previousModel) - Number(a === previousModel));
    }

    let quotaFull = true; // Yalnız BÜTÜN modeller 429 verirse "kota doldu" denir
    for (const model of models) {
      const result = await callGemini(model, apiKey, contents);
      if (result.content) {
        return json(200, { content: result.content, model });
      }
      quotaFull = quotaFull && result.status === 429;
    }
    return json(502, { error: quotaFull ? 'quota' : 'upstream' });
  } catch (error) {
    console.error('coach', error instanceof Error ? error.message : 'bilinmeyen hata');
    return json(502, { error: 'upstream' });
  }
}
