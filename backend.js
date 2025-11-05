// backend.js - Disha_fit API Server (Vercel + Neon PostgreSQL)

const express = require('express');
const { Pool } = require('pg');
const cors = require('cors');
require('dotenv').config();

const app = express();

// ✅ حد أقصى للبيانات متوافق مع Vercel (4.5MB)
app.use(express.json({ limit: '4mb' }));
app.use(express.urlencoded({ limit: '4mb', extended: true }));

// ✅ CORS محسّن لـ Vercel
const allowedOrigins = [
  'http://localhost:3000',
  'http://localhost:5000',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5000',
  process.env.FRONTEND_URL || 'http://localhost:5000'
];

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else if (process.env.NODE_ENV !== 'production') {
      if (origin?.includes('localhost') || origin?.includes('127.0.0.1')) {
        callback(null, true);
      } else {
        callback(new Error('Not allowed by CORS'));
      }
    } else {
      callback(null, true);
    }
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  credentials: true,
  allowedHeaders: ['Content-Type', 'Authorization']
}));

app.options('*', cors());

// ✅ اتصال Neon PostgreSQL
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: {
    rejectUnauthorized: false
  },
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

pool.on('error', (err) => {
  console.error('❌ Unexpected error on idle client', err);
});

pool.on('connect', () => {
  console.log('✅ Database connected');
});

let adminPassword = process.env.ADMIN_PASSWORD || 'Disha_2025';
console.log('🔐 Admin Password loaded from .env');

async function loadAdminPassword() {
  try {
    const result = await pool.query(
      "SELECT value FROM admin_settings WHERE key = 'admin_password' LIMIT 1"
    );
    if (result.rows.length > 0) {
      adminPassword = result.rows[0].value;
      console.log('✅ Admin password loaded from database');
    }
  } catch (error) {
    console.log('⚠️ Using default password:', error.message);
  }
}

async function initializeDB() {
  try {
    console.log('🔧 Initializing database...');

    await pool.query(`
      CREATE TABLE IF NOT EXISTS orders (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        phone VARCHAR(20) NOT NULL,
        email VARCHAR(255),
        package VARCHAR(255) NOT NULL,
        price DECIMAL(10, 2) NOT NULL,
        goal VARCHAR(255),
        weight DECIMAL(5, 2),
        height INT,
        status VARCHAR(50) DEFAULT 'pending',
        image_body TEXT,
        image_payment TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS admin_settings (
        id SERIAL PRIMARY KEY,
        key VARCHAR(100) UNIQUE NOT NULL,
        value TEXT NOT NULL,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    console.log('✅ Database tables created successfully');
    await loadAdminPassword();

  } catch (error) {
    console.error('❌ Database initialization error:', error.message);
  }
}

initializeDB();

// ========== Health Check ==========

app.get('/api/health', (req, res) => {
  res.json({
    status: 'OK',
    message: 'Server is running',
    environment: process.env.NODE_ENV,
    timestamp: new Date().toISOString()
  });
});

app.get('/api/health-db', async (req, res) => {
  try {
    const result = await pool.query('SELECT NOW()');
    res.json({
      status: 'OK',
      message: 'Database connected',
      timestamp: result.rows[0].now
    });
  } catch (error) {
    res.status(500).json({
      status: 'ERROR',
      message: 'Database connection failed',
      error: error.message
    });
  }
});

// ========== Authentication API ==========

app.post('/api/auth/verify', (req, res) => {
  try {
    const { password } = req.body;

    if (!password) {
      return res.status(400).json({ error: 'Password required' });
    }

    if (password === adminPassword) {
      console.log('✅ Successful login attempt');
      res.json({ valid: true, message: 'Password is correct' });
    } else {
      console.log('❌ Failed login attempt');
      res.status(401).json({ valid: false, message: 'Invalid password' });
    }
  } catch (error) {
    console.error('Error verifying password:', error);
    res.status(500).json({ error: 'Server error', details: error.message });
  }
});

app.post('/api/auth/change-password', async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Both passwords required' });
    }

    if (currentPassword !== adminPassword) {
      return res.status(401).json({ error: 'Current password is incorrect' });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }

    adminPassword = newPassword;

    try {
      await pool.query(
        `INSERT INTO admin_settings (key, value)
         VALUES ('admin_password', $1)
         ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = CURRENT_TIMESTAMP`,
        [newPassword]
      );
      console.log('✅ Password changed successfully');
      res.json({ success: true, message: 'Password changed successfully' });
    } catch (dbError) {
      console.error('❌ Error saving password:', dbError);
      return res.status(500).json({ error: 'Failed to save password to database' });
    }
  } catch (error) {
    console.error('Error changing password:', error);
    res.status(500).json({ error: 'Failed to change password' });
  }
});

// ========== Orders API ==========

// الحصول على جميع الطلبات
app.get('/api/orders', async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT * FROM orders ORDER BY created_at DESC LIMIT 1000'
    );
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching orders:', error);
    res.status(500).json({ error: 'Failed to fetch orders', details: error.message });
  }
});

// الحصول على طلب واحد
app.get('/api/orders/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query(
      'SELECT * FROM orders WHERE id = $1',
      [id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Order not found' });
    }
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Error fetching order:', error);
    res.status(500).json({ error: 'Failed to fetch order' });
  }
});

// ✅ دالة للتحقق من حجم الصور
function validateImageSize(base64String, maxSizeKB = 500) {
  if (!base64String || typeof base64String !== 'string') return true;
  if (base64String.length < 20) return true; // صورة فارغة
  
  const sizeInBytes = Buffer.byteLength(base64String, 'utf8');
  const sizeInKB = sizeInBytes / 1024;
  
  console.log(`📊 Image size check: ${sizeInKB.toFixed(2)}KB (max: ${maxSizeKB}KB)`);
  
  return sizeInKB <= maxSizeKB;
}

// إنشاء طلب جديد
app.post('/api/orders', async (req, res) => {
  try {
    const {
      name,
      phone,
      email,
      package: pkg,
      price,
      goal,
      weight,
      height,
      image_body,
      image_payment
    } = req.body;

    if (!name || !phone || !pkg || !price) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    // ✅ التحقق من حجم الصور
    if (image_body && !validateImageSize(image_body, 500)) {
      return res.status(413).json({ error: 'Body image is too large (max 500KB)' });
    }
    if (image_payment && !validateImageSize(image_payment, 500)) {
      return res.status(413).json({ error: 'Payment image is too large (max 500KB)' });
    }

    // ✅ تحقق من أن الصور بتبدأ بـ data:image
    let finalImageBody = image_body;
    let finalImagePayment = image_payment;
    
    if (image_body && !image_body.startsWith('data:image')) {
      console.warn('⚠️ Body image missing data:image prefix, adding it');
      finalImageBody = 'data:image/jpeg;base64,' + image_body;
    }
    
    if (image_payment && !image_payment.startsWith('data:image')) {
      console.warn('⚠️ Payment image missing data:image prefix, adding it');
      finalImagePayment = 'data:image/jpeg;base64,' + image_payment;
    }

    console.log('📊 Creating order with:', {
      name: name,
      phone: phone,
      has_body_image: !!finalImageBody,
      body_image_size: finalImageBody ? (finalImageBody.length / 1024).toFixed(2) + 'KB' : 'none',
      has_payment_image: !!finalImagePayment,
      payment_image_size: finalImagePayment ? (finalImagePayment.length / 1024).toFixed(2) + 'KB' : 'none'
    });

    const result = await pool.query(
      `INSERT INTO orders (name, phone, email, package, price, goal, weight, height, image_body, image_payment, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING *`,
      [
        name,
        phone,
        email || null,
        pkg,
        price,
        goal || null,
        weight || null,
        height || null,
        finalImageBody || null,
        finalImagePayment || null,
        'pending'
      ]
    );

    console.log('✅ New order created:', result.rows[0].id);
    res.status(201).json(result.rows[0]);
  } catch (error) {
    console.error('Error creating order:', error);
    
    if (error.message.includes('value too long')) {
      return res.status(413).json({ error: 'Image data is too large' });
    }
    
    res.status(500).json({ error: 'Failed to create order', details: error.message });
  }
});

// تحديث طلب
app.put('/api/orders/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { status, name, phone, email, package: pkg, price, goal, weight, height, image_body, image_payment } = req.body;

    if (!name || !phone || !pkg || !price) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    // ✅ التحقق من حجم الصور
    if (image_body && !validateImageSize(image_body, 500)) {
      return res.status(413).json({ error: 'Body image is too large (max 500KB)' });
    }
    if (image_payment && !validateImageSize(image_payment, 500)) {
      return res.status(413).json({ error: 'Payment image is too large (max 500KB)' });
    }

    const result = await pool.query(
      `UPDATE orders
       SET name = $1, phone = $2, email = $3, package = $4, price = $5,
           goal = $6, weight = $7, height = $8, status = $9, 
           image_body = COALESCE($10, image_body),
           image_payment = COALESCE($11, image_payment),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $12
       RETURNING *`,
      [name, phone, email || null, pkg, price, goal || null, weight || null, height || null, status || 'pending', image_body || null, image_payment || null, id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Order not found' });
    }

    console.log('✅ Order updated:', id);
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Error updating order:', error);
    
    if (error.message.includes('value too long')) {
      return res.status(413).json({ error: 'Image data is too large' });
    }
    
    res.status(500).json({ error: 'Failed to update order' });
  }
});

// حذف طلب
app.delete('/api/orders/:id', async (req, res) => {
  try {
    const { id } = req.params;

    const result = await pool.query(
      'DELETE FROM orders WHERE id = $1 RETURNING *',
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Order not found' });
    }

    console.log('✅ Order deleted:', id);
    res.json({ message: 'Order deleted successfully', order: result.rows[0] });
  } catch (error) {
    console.error('Error deleting order:', error);
    res.status(500).json({ error: 'Failed to delete order' });
  }
});

// تحديث حالة الطلب
app.patch('/api/orders/:id/status', async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!status) {
      return res.status(400).json({ error: 'Status is required' });
    }

    const result = await pool.query(
      `UPDATE orders
       SET status = $1, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2
       RETURNING *`,
      [status, id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Order not found' });
    }

    console.log('✅ Order status updated:', id, '->', status);
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Error updating status:', error);
    res.status(500).json({ error: 'Failed to update status' });
  }
});

// الإحصائيات
app.get('/api/stats', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        COUNT(*)::int as total,
        COUNT(CASE WHEN status = 'pending' THEN 1 END)::int as pending,
        COUNT(CASE WHEN status = 'processing' THEN 1 END)::int as processing,
        COUNT(CASE WHEN status = 'completed' THEN 1 END)::int as completed,
        COUNT(CASE WHEN status = 'cancelled' THEN 1 END)::int as cancelled,
        COALESCE(SUM(CASE WHEN status = 'processing' THEN price ELSE 0 END), 0)::float as revenue
      FROM orders
    `);
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Error fetching stats:', error);
    res.status(500).json({ error: 'Failed to fetch stats', details: error.message });
  }
});

// ========== Error Handling ==========

app.use((err, req, res, next) => {
  console.error('🚨 Unhandled error:', err);
  
  if (err.message.includes('request entity too large')) {
    return res.status(413).json({
      error: 'Request too large',
      message: 'Images are too large. Please compress them before uploading.'
    });
  }
  
  res.status(500).json({
    error: 'Internal server error',
    message: process.env.NODE_ENV === 'production' ? 'An error occurred' : err.message
  });
});

app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// ========== Server Startup ==========

if (process.env.VERCEL) {
  console.log('🚀 Running on Vercel');
  module.exports = app;
} else {
  const PORT = process.env.PORT || 5000;
  app.listen(PORT, () => {
    console.log(`🚀 Server running on http://localhost:${PORT}`);
    console.log(`📊 Health: http://localhost:${PORT}/api/health`);
    console.log(`🗄️  Database: http://localhost:${PORT}/api/health-db`);
    console.log(`🔐 Environment: ${process.env.NODE_ENV}`);
  });
}

module.exports = app;