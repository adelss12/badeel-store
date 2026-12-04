import { execFile } from 'child_process';
import 'dotenv/config';
import express from 'express';
import { Pool } from 'pg';

const app = express();
const db = new Pool({ connectionString: process.env.DATABASE_URL });

// تقديم ملفات الواجهة الأمامية من مجلد public
app.use(express.static('public'));

function extractAppId(input) {
  const match = input.match(/id(\d+)/);
  return match ? match[1] : null;
}

async function fetchFromAppleStore(query, country = 'sa') {
  const appId = extractAppId(query);
  const url = appId
    ? `https://itunes.apple.com/lookup?id=${appId}&country=${country}`
    : `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=software&country=${country}&limit=10`;

  const response = await fetch(url);
  if (!response.ok) throw new Error('فشل الاتصال بـ iTunes API');

  const data = await response.json();
  return (data.results || []).map(item => ({
    appleId: item.trackId,
    name: item.trackName,
    developer: item.artistName,
    category: item.primaryGenreName,
    price: item.price,
    formattedPrice: item.formattedPrice || 'Free',
    rating: item.averageUserRating || 0,
    description: item.description || '',
    icon: item.artworkUrl100 || '',
    storeUrl: item.trackViewUrl || ''
  }));
}

async function getFunctionalEmbedding(text) {
  const res = await fetch(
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
  const data = await res.json();
  if (!res.ok || !data.embedding?.values) {
    throw new Error(data.error?.message || 'Embedding failed');
  }
  return data.embedding.values;
}

app.get('/api/alternatives', async (req, res) => {
  try {
    const { q = '', mode = 'func', pricing = 'all', openSource = 'false' } = req.query;
    if (!q.trim()) {
      return res.json({ referenceApp: null, alternatives: [] });
    }

    let targetText = q;
    let referenceApp = null;

    if (mode === 'app') {
      const results = await fetchFromAppleStore(q);
      if (results.length > 0) {
        referenceApp = results[0];
        targetText = `${referenceApp.name} - ${referenceApp.category}: ${referenceApp.description.slice(0, 1500)}`;
      }
    }

    const queryVector = await getFunctionalEmbedding(targetText);
    const vectorLiteral = `[${queryVector.join(',')}]`;

    const sql = `
      SELECT
        apple_id, name, developer, category, pricing_type, price_label,
        is_open_source, rating, description, icon_url, store_url,
        ROUND((1 - (embedding <=> $1::vector)) * 100) AS similarity_score
      FROM apps
      WHERE ($2 = 'all' OR pricing_type = $2)
        AND ($3 = false OR is_open_source = true)
        AND ($4::bigint IS NULL OR apple_id != $4)
      ORDER BY embedding <=> $1::vector ASC
      LIMIT 15;
    `;

    const { rows } = await db.query(sql, [
      vectorLiteral,
      pricing,
      openSource === 'true',
      referenceApp ? referenceApp.appleId : null
    ]);

    res.json({ referenceApp, alternatives: rows });
  } catch (err) {
    console.error('Search error:', err.message);
    res.status(500).json({ error: 'حدث خطأ أثناء البحث عن البدائل' });
  }
});

function startAutoSync() {
  const ONE_DAY_MS = 24 * 60 * 60 * 1000;
  setInterval(() => {
    console.log('بدء التحديث التلقائي اليومي لتطبيقات App Store...');
    execFile('node', ['seed.js'], (err, stdout) => {
      if (err) console.error('Auto-sync error:', err.message);
      else console.log('اكتمل التحديث التلقائي:\n', stdout);
    });
  }, ONE_DAY_MS);
}

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
  startAutoSync();
});