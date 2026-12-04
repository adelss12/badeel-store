import 'dotenv/config';
import { Pool } from 'pg';

const db = new Pool({ connectionString: process.env.DATABASE_URL });

const SEED_TOPICS = [
  'media player mkv',
  'video player',
  'note taking markdown',
  'photo editor raw',
  'pdf editor reader'
];

async function detectPricingAccurate(item) {
  if (Number(item.price || 0) > 0) {
    return { type: 'one-time', label: item.formattedPrice || 'Paid' };
  }

  if (item.trackViewUrl) {
    try {
      const pageRes = await fetch(item.trackViewUrl, {
        signal: AbortSignal.timeout(4000),
        headers: { 'User-Agent': 'Mozilla/5.0' }
      });
      if (pageRes.ok) {
        const html = await pageRes.text();
        if (html.includes('In-App Purchases') || html.includes('عمليات الشراء داخل التطبيق')) {
          return { type: 'freemium', label: 'Free + optional purchases' };
        }
        return { type: 'free', label: 'Free' };
      }
    } catch {
      // في حال انتهاء المهلة ننتقل للفحص الاحتياطي من الوصف
    }
  }

  const desc = (item.description || '').toLowerCase();
  const subKeywords = ['subscription', 'free trial', 'monthly', 'yearly', 'in-app purchase', 'unlock pro'];
  if (subKeywords.some(k => desc.includes(k))) {
    return { type: 'freemium', label: 'Free + optional purchases' };
  }

  return { type: 'free', label: 'Free' };
}

function detectOpenSource(item) {
  const knownApps = ['vlc', 'joplin', 'collabora', 'signal', 'bitwarden', 'firefox', 'kodi', 'keepassium'];
  const nameLower = (item.trackName || '').toLowerCase();
  if (knownApps.some(k => nameLower.includes(k))) return true;

  const combinedText = `${item.sellerUrl || ''} ${item.description || ''}`.toLowerCase();
  const repoHints = ['github.com/', 'gitlab.com/', 'codeberg.org/', 'open source', 'open-source', 'gpl', 'mit license'];
  return repoHints.some(hint => combinedText.includes(hint));
}

async function getEmbedding(text) {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:embedContent?key=${process.env.GEMINI_API_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: { parts: [{ text }] },
        outputDimensionality: 768
      })
    }
  );
  const data = await response.json();
  if (!response.ok || !data.embedding?.values) {
    throw new Error(data.error?.message || 'Embedding failed');
  }
  return `[${data.embedding.values.join(',')}]`;
}

async function seed() {
  const seenIds = new Set();
  let count = 0;

  for (const topic of SEED_TOPICS) {
    console.log(`جاري جلب تطبيقات: ${topic}...`);
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(topic)}&entity=software&country=sa&limit=8`;
    const res = await fetch(url);
    const data = await res.json();

    for (const item of data.results || []) {
      if (seenIds.has(item.trackId)) continue;
      seenIds.add(item.trackId);

      const pricing = await detectPricingAccurate(item);
      const isOpenSource = detectOpenSource(item);
      const textForEmbedding = `${item.trackName} (${item.primaryGenreName}): ${(item.description || '').slice(0, 1500)}`;

      try {
        const vectorLiteral = await getEmbedding(textForEmbedding);

        await db.query(
          `INSERT INTO apps (
            apple_id, name, developer, category, pricing_type, price_label,
            is_open_source, rating, description, icon_url, store_url, embedding
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::vector)
          ON CONFLICT (apple_id) DO UPDATE SET
            name = EXCLUDED.name,
            pricing_type = EXCLUDED.pricing_type,
            price_label = EXCLUDED.price_label,
            is_open_source = EXCLUDED.is_open_source,
            rating = EXCLUDED.rating,
            description = EXCLUDED.description,
            icon_url = EXCLUDED.icon_url,
            embedding = EXCLUDED.embedding,
            updated_at = NOW()`,
          [
            item.trackId,
            item.trackName,
            item.artistName,
            item.primaryGenreName,
            pricing.type,
            pricing.label,
            isOpenSource,
            item.averageUserRating || 0,
            item.description || '',
            item.artworkUrl100 || '',
            item.trackViewUrl || '',
            vectorLiteral
          ]
        );

        count++;
        console.log(`✓ تم حفظ: ${item.trackName} [${pricing.type}]`);
        await new Promise(r => setTimeout(r, 250));
      } catch (err) {
        console.error(`✗ تخطي ${item.trackName}:`, err.message);
      }
    }
  }

  console.log(`\nاكتملت الفهرسة بنجاح! إجمالي التطبيقات المحفوظة: ${count}`);
  await db.end();
}

seed();