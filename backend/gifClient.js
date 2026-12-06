// StuntCock — Giphy GIF search
// Searches Giphy for a contextually relevant GIF given a message + reply.
// Returns a public GIF URL string, or null on failure.

const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { getSetting } = require('./db');

function getGiphyKey() {
  return process.env.GIPHY_API_KEY || getSetting('giphy_api_key') || '';
}

const MAX_REDIRECTS = 3;
const MAX_BYTES = 10 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 15000;

function isAllowedGiphyUrl(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password) return false;
  if (u.port && u.port !== '443') return false;
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  return host === 'giphy.com' || host.endsWith('.giphy.com');
}

function discard(req) {
  req.removeAllListeners('error');
  req.on('error', () => {});
  req.destroy();
}

function httpGet(url) {
  return new Promise((resolve, reject) => {
    if (!isAllowedGiphyUrl(url)) return reject(new Error('Blocked non-GIPHY URL'));
    const req = https.get(url, (res) => {
      if (res.statusCode < 200 || res.statusCode >= 300) {
        discard(req);
        return reject(new Error(`GIPHY API returned HTTP ${res.statusCode}`));
      }
      const chunks = [];
      let size = 0;
      res.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BYTES) {
          req.destroy(new Error('GIPHY API response too large'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch (e) { reject(e); }
      });
      res.on('error', reject);
    });
    req.setTimeout(REQUEST_TIMEOUT_MS, () => req.destroy(new Error('GIPHY API request timed out')));
    req.on('error', reject);
  });
}

function extractSearchTerm(messageBody, replyText) {
  const combined = (messageBody + ' ' + replyText).toLowerCase();

  const moods = [
    { terms: ['miss you','missing you','i miss'], q: 'missing you sweet' },
    { terms: ['love you','i love','so in love'], q: 'love you romantic' },
    { terms: ['good morning','morning'], q: 'good morning sweet' },
    { terms: ['good night','goodnight','sweet dreams'], q: 'good night sweet' },
    { terms: ['thinking of you','thought of you'], q: 'thinking of you' },
    { terms: ["you're amazing","you're the best","you're so"], q: 'you are amazing' },
    { terms: ['funny','haha','lol','hilarious','laugh'], q: 'funny cute reaction' },
    { terms: ['proud of you','so proud'], q: 'proud of you' },
    { terms: ['happy','excited','yay','great news'], q: 'happy excited' },
    { terms: ['hug','cuddle','snuggle'], q: 'sending hugs' },
    { terms: ['cute','adorable'], q: 'cute adorable' },
    { terms: ['beautiful','gorgeous','stunning'], q: 'you are beautiful' },
    { terms: ['kiss','kisses','xoxo'], q: 'sending kisses' },
    { terms: ['sweet','sweetie','honey','baby'], q: 'sweet romantic' },
  ];

  for (const { terms, q } of moods) {
    if (terms.some(t => combined.includes(t))) return q;
  }

  const stopWords = new Set(['the','a','an','is','it','to','of','and','in','you','i','me','my','your','was','be','are','this','that','have','for','on','with','he','she','they','we']);
  const words = replyText.toLowerCase().replace(/[^a-z\s]/g, '').split(/\s+/)
    .filter(w => w.length > 3 && !stopWords.has(w));
  if (words.length >= 2) return words.slice(0, 2).join(' ') + ' sweet';
  if (words.length === 1) return words[0] + ' sweet';
  return 'sweet romantic';
}

function downloadToTemp(url, redirectsLeft = MAX_REDIRECTS) {
  return new Promise((resolve, reject) => {
    if (!isAllowedGiphyUrl(url)) return reject(new Error('Blocked non-GIPHY GIF URL'));

    const req = https.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        discard(req);
        if (redirectsLeft <= 0) return reject(new Error('Too many GIF redirects'));
        let next;
        try { next = new URL(res.headers.location, url).toString(); }
        catch { return reject(new Error('Invalid GIF redirect')); }
        return downloadToTemp(next, redirectsLeft - 1).then(resolve, reject);
      }
      if (res.statusCode < 200 || res.statusCode >= 300) {
        discard(req);
        return reject(new Error(`GIF download returned HTTP ${res.statusCode}`));
      }
      if (Number(res.headers['content-length']) > MAX_BYTES) {
        discard(req);
        return reject(new Error('GIF too large'));
      }

      const tmpPath = path.join(os.tmpdir(), `stuntcock_gif_${Date.now()}.gif`);
      const file = fs.createWriteStream(tmpPath);
      let size = 0;
      let failed = false;
      const fail = (e) => {
        if (failed) return;
        failed = true;
        req.destroy();
        file.destroy();
        fs.unlink(tmpPath, () => {});
        reject(e);
      };
      res.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BYTES) fail(new Error('GIF too large'));
      });
      res.on('error', fail);
      res.on('aborted', () => fail(new Error('GIF download aborted')));
      file.on('error', fail);
      file.on('finish', () => { if (!failed) file.close(() => resolve(tmpPath)); });
      res.pipe(file);
    });
    req.setTimeout(REQUEST_TIMEOUT_MS, () => req.destroy(new Error('GIF download timed out')));
    req.on('error', reject);
  });
}

async function fetchGifPath(messageBody, replyText) {
  const key = getGiphyKey();
  if (!key) return null;

  const q = extractSearchTerm(messageBody, replyText);
  const url = `https://api.giphy.com/v1/gifs/search?q=${encodeURIComponent(q)}&api_key=${key}&limit=8&rating=pg-13`;

  try {
    const data = await httpGet(url);
    const results = data?.data;
    if (!results?.length) return null;

    const pick = results[Math.floor(Math.random() * results.length)];
    const gifUrl = pick?.images?.downsized?.url || pick?.images?.original?.url || null;
    if (!gifUrl) return null;

    return await downloadToTemp(gifUrl);
  } catch (e) {
    console.error('[StuntCock] GIF fetch error:', e.message);
    return null;
  }
}

module.exports = { fetchGifPath, isAllowedGiphyUrl, downloadToTemp, MAX_REDIRECTS, MAX_BYTES };
