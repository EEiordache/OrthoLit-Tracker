/**
 * OrthoLit Tracker - Full Stack Server for Cloud Deployment
 * 
 * This single file runs both:
 * 1. The backend API (talks to PubMed)
 * 2. The frontend website (what you see in your browser)
 */

const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cron = require('node-cron');
const path = require('path');
const Database = require('better-sqlite3');
const fetch = require('node-fetch');

// Create the Express application
const app = express();
const PORT = process.env.PORT || 3001;
const JWT_SECRET = process.env.JWT_SECRET || 'ortholit-secret-key-' + Math.random().toString(36).substring(7);

// Middleware setup
app.use(cors());
app.use(express.json());

// Initialize SQLite Database
const dbPath = process.env.DATABASE_PATH || path.join(__dirname, 'ortholit.db');
const db = new Database(dbPath);

// Create database tables if they don't exist
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    name TEXT,
    specialty TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS user_topics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    topic_id TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    UNIQUE(user_id, topic_id)
  );

  CREATE TABLE IF NOT EXISTS articles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pmid TEXT UNIQUE NOT NULL,
    title TEXT NOT NULL,
    authors TEXT,
    journal TEXT,
    pub_date TEXT,
    abstract TEXT,
    doi TEXT,
    pmc_id TEXT,
    topics TEXT,
    fetched_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS user_article_views (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    article_id INTEGER NOT NULL,
    viewed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (article_id) REFERENCES articles(id)
  );
`);

console.log('✅ Database initialized');

// ============================================
// ORTHOPEDIC TOPICS WITH MESH TERMS
// ============================================

const ORTHOPEDIC_TOPICS = {
  'acl-reconstruction': {
    name: 'ACL Reconstruction',
    searchQuery: '("Anterior Cruciate Ligament Reconstruction"[MeSH] OR "ACL reconstruction"[tiab] OR "anterior cruciate ligament"[tiab])',
  },
  'meniscus-repair': {
    name: 'Meniscus Repair',
    searchQuery: '("Meniscus"[MeSH] OR "Meniscectomy"[MeSH] OR "meniscal repair"[tiab] OR "meniscus tear"[tiab] OR "meniscal tear"[tiab])',
  },
  'knee-arthroplasty': {
    name: 'Knee Arthroplasty',
    searchQuery: '("Arthroplasty, Replacement, Knee"[MeSH] OR "total knee arthroplasty"[tiab] OR "TKA"[tiab] OR "knee replacement"[tiab])',
  },
  'hip-arthroplasty': {
    name: 'Hip Arthroplasty',
    searchQuery: '("Arthroplasty, Replacement, Hip"[MeSH] OR "total hip arthroplasty"[tiab] OR "THA"[tiab] OR "hip replacement"[tiab])',
  },
  'rotator-cuff': {
    name: 'Rotator Cuff Surgery',
    searchQuery: '("Rotator Cuff"[MeSH] OR "Rotator Cuff Injuries"[MeSH] OR "rotator cuff repair"[tiab] OR "rotator cuff tear"[tiab])',
  },
  'shoulder-instability': {
    name: 'Shoulder Instability',
    searchQuery: '("Shoulder Dislocation"[MeSH] OR "shoulder instability"[tiab] OR "Bankart"[tiab] OR "Latarjet"[tiab])',
  },
  'cartilage-restoration': {
    name: 'Cartilage Restoration',
    searchQuery: '("Cartilage, Articular"[MeSH] OR "microfracture"[tiab] OR "OATS"[tiab] OR "autologous chondrocyte"[tiab] OR "MACI"[tiab] OR "cartilage repair"[tiab])',
  },
  'sports-medicine': {
    name: 'Sports Medicine',
    searchQuery: '("Sports Medicine"[MeSH] OR "Athletic Injuries"[MeSH])',
  },
  'spine-surgery': {
    name: 'Spine Surgery',
    searchQuery: '("Spinal Fusion"[MeSH] OR "Diskectomy"[MeSH] OR "Laminectomy"[MeSH] OR "spine surgery"[tiab] OR "lumbar fusion"[tiab])',
  },
  'trauma-fractures': {
    name: 'Orthopedic Trauma',
    searchQuery: '("Fracture Fixation"[MeSH] OR "Fractures, Bone"[MeSH] OR "orthopedic trauma"[tiab])',
  },
  'ankle-foot': {
    name: 'Foot & Ankle Surgery',
    searchQuery: '("Ankle"[MeSH] OR "Foot"[MeSH] OR "ankle arthroplasty"[tiab] OR "Achilles tendon"[tiab] OR "bunion"[tiab])',
  },
  'hand-wrist': {
    name: 'Hand & Wrist Surgery',
    searchQuery: '("Hand"[MeSH] OR "Wrist"[MeSH] OR "carpal tunnel"[tiab] OR "hand surgery"[tiab])',
  },
  'pediatric-orthopedics': {
    name: 'Pediatric Orthopedics',
    searchQuery: '(("Pediatrics"[MeSH] OR "Child"[MeSH]) AND ("Orthopedics"[MeSH] OR "orthopedic"[tiab]))',
  },
  'osteoarthritis': {
    name: 'Osteoarthritis',
    searchQuery: '("Osteoarthritis"[MeSH] OR "degenerative joint disease"[tiab])',
  },
  'biologics-prp': {
    name: 'Biologics & PRP',
    searchQuery: '("Platelet-Rich Plasma"[MeSH] OR "PRP"[tiab] OR "orthobiologics"[tiab] OR ("Stem Cells"[MeSH] AND orthopedic))',
  },
  'pcl-multiligament': {
    name: 'PCL & Multiligament Knee',
    searchQuery: '("Posterior Cruciate Ligament"[MeSH] OR "PCL reconstruction"[tiab] OR "multiligament knee"[tiab] OR "knee dislocation"[tiab])',
  },
  'osteotomy': {
    name: 'Osteotomy',
    searchQuery: '("Osteotomy"[MeSH] OR "high tibial osteotomy"[tiab] OR "HTO"[tiab] OR "distal femoral osteotomy"[tiab])',
  },
  'elbow-surgery': {
    name: 'Elbow Surgery',
    searchQuery: '("Elbow"[MeSH] OR "Tommy John"[tiab] OR "UCL reconstruction"[tiab] OR "elbow arthroplasty"[tiab])',
  },
  'infection-orthopedic': {
    name: 'Orthopedic Infections',
    searchQuery: '("Prosthesis-Related Infections"[MeSH] OR "Osteomyelitis"[MeSH] OR "periprosthetic infection"[tiab] OR "PJI"[tiab])',
  },
  'rehabilitation': {
    name: 'Orthopedic Rehabilitation',
    searchQuery: '(("Rehabilitation"[MeSH] AND orthopedic) OR "postoperative rehabilitation"[tiab] OR "return to sport"[tiab])',
  }
};

// ============================================
// PUBMED API FUNCTIONS
// ============================================

const PUBMED_BASE_URL = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';

async function searchPubMed(query, daysBack = 7, maxResults = 100) {
  try {
    const endDate = new Date();
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - daysBack);
    
    const formatDate = (d) => d.toISOString().split('T')[0].replace(/-/g, '/');
    
    const searchUrl = `${PUBMED_BASE_URL}/esearch.fcgi?db=pubmed&term=${encodeURIComponent(query)}&datetype=pdat&mindate=${formatDate(startDate)}&maxdate=${formatDate(endDate)}&retmax=${maxResults}&retmode=json&sort=pub_date`;
    
    console.log(`🔍 Searching PubMed: ${query.substring(0, 50)}...`);
    
    const response = await fetch(searchUrl);
    const data = await response.json();
    
    if (data.esearchresult && data.esearchresult.idlist) {
      console.log(`   Found ${data.esearchresult.idlist.length} articles`);
      return data.esearchresult.idlist;
    }
    return [];
  } catch (error) {
    console.error('PubMed search error:', error);
    return [];
  }
}

async function fetchArticleDetails(pmids) {
  if (!pmids || pmids.length === 0) return [];
  
  try {
    const summaryUrl = `${PUBMED_BASE_URL}/esummary.fcgi?db=pubmed&id=${pmids.join(',')}&retmode=json`;
    const summaryResponse = await fetch(summaryUrl);
    const summaryData = await summaryResponse.json();
    
    const abstractUrl = `${PUBMED_BASE_URL}/efetch.fcgi?db=pubmed&id=${pmids.join(',')}&rettype=abstract&retmode=xml`;
    const abstractResponse = await fetch(abstractUrl);
    const abstractXml = await abstractResponse.text();
    
    const abstracts = {};
    const abstractMatches = abstractXml.matchAll(/<PMID[^>]*>(\d+)<\/PMID>[\s\S]*?<AbstractText[^>]*>([\s\S]*?)<\/AbstractText>/g);
    for (const match of abstractMatches) {
      abstracts[match[1]] = match[2].replace(/<[^>]+>/g, '').trim();
    }
    
    const articles = [];
    if (summaryData.result) {
      for (const pmid of pmids) {
        const article = summaryData.result[pmid];
        if (article && article.title) {
          let doi = null;
          let pmcId = null;
          if (article.articleids) {
            for (const id of article.articleids) {
              if (id.idtype === 'doi') doi = id.value;
              if (id.idtype === 'pmc') pmcId = id.value;
            }
          }
          
          articles.push({
            pmid: pmid,
            title: article.title,
            authors: article.authors ? article.authors.map(a => a.name).join(', ') : '',
            journal: article.source || '',
            pubDate: article.pubdate || '',
            abstract: abstracts[pmid] || '',
            doi: doi,
            pmcId: pmcId,
            pubmedUrl: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
            doiUrl: doi ? `https://doi.org/${doi}` : null,
            pmcUrl: pmcId ? `https://www.ncbi.nlm.nih.gov/pmc/articles/${pmcId}/` : null
          });
        }
      }
    }
    
    return articles;
  } catch (error) {
    console.error('Error fetching article details:', error);
    return [];
  }
}

async function fetchArticlesForTopic(topicId, daysBack = 7) {
  const topic = ORTHOPEDIC_TOPICS[topicId];
  if (!topic) return [];
  
  const pmids = await searchPubMed(topic.searchQuery, daysBack);
  const articles = await fetchArticleDetails(pmids);
  
  return articles.map(a => ({ ...a, topics: [topicId] }));
}

async function fetchArticlesForTopics(topicIds, daysBack = 7) {
  const allArticles = new Map();
  
  for (const topicId of topicIds) {
    await new Promise(resolve => setTimeout(resolve, 500));
    
    const articles = await fetchArticlesForTopic(topicId, daysBack);
    
    for (const article of articles) {
      if (allArticles.has(article.pmid)) {
        const existing = allArticles.get(article.pmid);
        if (!existing.topics.includes(topicId)) {
          existing.topics.push(topicId);
        }
      } else {
        allArticles.set(article.pmid, article);
      }
    }
  }
  
  return Array.from(allArticles.values());
}

// ============================================
// AUTHENTICATION MIDDLEWARE
// ============================================

function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  
  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  
  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) {
      return res.status(403).json({ error: 'Invalid or expired token' });
    }
    req.user = user;
    next();
  });
}

// ============================================
// API ROUTES
// ============================================

app.get('/api/topics', (req, res) => {
  const topics = Object.entries(ORTHOPEDIC_TOPICS).map(([id, topic]) => ({
    id,
    name: topic.name
  }));
  res.json(topics);
});

app.post('/api/register', async (req, res) => {
  try {
    const { email, password, name, specialty } = req.body;
    
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }
    
    const existingUser = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existingUser) {
      return res.status(400).json({ error: 'Email already registered' });
    }
    
    const hashedPassword = await bcrypt.hash(password, 10);
    
    const result = db.prepare(
      'INSERT INTO users (email, password, name, specialty) VALUES (?, ?, ?, ?)'
    ).run(email, hashedPassword, name || '', specialty || 'Orthopedic Surgery');
    
    const token = jwt.sign({ id: result.lastInsertRowid, email }, JWT_SECRET, { expiresIn: '30d' });
    
    res.json({
      token,
      user: {
        id: result.lastInsertRowid,
        email,
        name: name || '',
        specialty: specialty || 'Orthopedic Surgery'
      }
    });
  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({ error: 'Registration failed' });
  }
});

app.post('/api/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }
    
    const validPassword = await bcrypt.compare(password, user.password);
    if (!validPassword) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }
    
    const token = jwt.sign({ id: user.id, email: user.email }, JWT_SECRET, { expiresIn: '30d' });
    
    res.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        specialty: user.specialty
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Login failed' });
  }
});

app.get('/api/user/topics', authenticateToken, (req, res) => {
  const topics = db.prepare(
    'SELECT topic_id FROM user_topics WHERE user_id = ?'
  ).all(req.user.id);
  
  res.json(topics.map(t => t.topic_id));
});

app.post('/api/user/topics', authenticateToken, (req, res) => {
  try {
    const { topics } = req.body;
    
    if (!Array.isArray(topics)) {
      return res.status(400).json({ error: 'Topics must be an array' });
    }
    
    db.prepare('DELETE FROM user_topics WHERE user_id = ?').run(req.user.id);
    
    const insert = db.prepare('INSERT INTO user_topics (user_id, topic_id) VALUES (?, ?)');
    for (const topicId of topics) {
      if (ORTHOPEDIC_TOPICS[topicId]) {
        insert.run(req.user.id, topicId);
      }
    }
    
    res.json({ success: true, topics });
  } catch (error) {
    console.error('Error updating topics:', error);
    res.status(500).json({ error: 'Failed to update topics' });
  }
});

app.get('/api/articles', authenticateToken, async (req, res) => {
  try {
    const daysBack = parseInt(req.query.days) || 7;
    
    const userTopics = db.prepare(
      'SELECT topic_id FROM user_topics WHERE user_id = ?'
    ).all(req.user.id).map(t => t.topic_id);
    
    if (userTopics.length === 0) {
      return res.json([]);
    }
    
    console.log(`📚 Fetching articles for user ${req.user.email} (${userTopics.length} topics)`);
    const articles = await fetchArticlesForTopics(userTopics, daysBack);
    
    articles.sort((a, b) => new Date(b.pubDate) - new Date(a.pubDate));
    
    res.json(articles);
  } catch (error) {
    console.error('Error fetching articles:', error);
    res.status(500).json({ error: 'Failed to fetch articles' });
  }
});

app.post('/api/articles/refresh', authenticateToken, async (req, res) => {
  try {
    const daysBack = parseInt(req.query.days) || 3;
    
    const userTopics = db.prepare(
      'SELECT topic_id FROM user_topics WHERE user_id = ?'
    ).all(req.user.id).map(t => t.topic_id);
    
    if (userTopics.length === 0) {
      return res.json([]);
    }
    
    console.log(`🔄 Refreshing articles for user ${req.user.email}`);
    const articles = await fetchArticlesForTopics(userTopics, daysBack);
    
    articles.sort((a, b) => new Date(b.pubDate) - new Date(a.pubDate));
    
    res.json(articles);
  } catch (error) {
    console.error('Error refreshing articles:', error);
    res.status(500).json({ error: 'Failed to refresh articles' });
  }
});

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ============================================
// SCHEDULED TASKS - Daily article fetch
// ============================================

cron.schedule('0 6 * * *', async () => {
  console.log('⏰ Running scheduled daily article fetch...');
  
  try {
    const allTopics = db.prepare(
      'SELECT DISTINCT topic_id FROM user_topics'
    ).all().map(t => t.topic_id);
    
    if (allTopics.length > 0) {
      console.log(`📚 Fetching articles for ${allTopics.length} topics`);
      const articles = await fetchArticlesForTopics(allTopics, 2);
      console.log(`✅ Fetched ${articles.length} articles`);
    }
  } catch (error) {
    console.error('Scheduled fetch error:', error);
  }
});

// ============================================
// SERVE FRONTEND
// ============================================

app.use(express.static(path.join(__dirname, 'public')));

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ============================================
// START SERVER
// ============================================

app.listen(PORT, '0.0.0.0', () => {
  console.log(`
  ╔═══════════════════════════════════════════════════════╗
  ║                                                       ║
  ║   🦴 OrthoLit Tracker Server Running!                 ║
  ║                                                       ║
  ║   Port: ${PORT}                                          ║
  ║                                                       ║
  ║   The server is now running and will:                 ║
  ║   • Serve the web application                         ║
  ║   • Handle user authentication                        ║
  ║   • Fetch articles from PubMed                        ║
  ║   • Run daily scheduled searches at 6:00 AM           ║
  ║                                                       ║
  ╚═══════════════════════════════════════════════════════╝
  `);
});

module.exports = app;
