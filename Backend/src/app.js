// src/app.js
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import cookieParser from 'cookie-parser';
import { errorHandler } from './middleware/error.middleware.js';

import mongoose from 'mongoose';
import authRoutes from './routes/auth.routes.js';
import userRoutes from './routes/user.routes.js';
import adminRoutes from './routes/admin.routes.js';
import merchantRoutes from './routes/merchant.routes.js';
import deliveryRiderRoutes from './routes/deliveryRider.routes.js';
import courierOrderRoutes from './routes/courierOrder.routes.js';
import cronRoutes from './routes/cron.routes.js';
import mapRoutes from './routes/map.routes.js';
import otaRoutes from './routes/ota.routes.js';
import { razorpayWebhook } from './controllers/userControllers/order.controllers.js';
import { allowedOrigins } from './config/cors.js';
import { getIO } from './config/socket.js';
import swaggerUi from 'swagger-ui-express';
import { swaggerSpec } from './config/swagger.js';
import { resolveDownloadUrl } from './helperFns/downloadRedirect.js';

const app = express();

// Trust first proxy (needed for express-rate-limit behind ngrok/Render/etc.)
app.set('trust proxy', 1);

// ---- Security Middlewares ----
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'", "https://cdnjs.cloudflare.com"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        imgSrc: ["'self'", "data:", "https://*"],
        connectSrc: ["'self'", "https://ff-api-web-2.onrender.com", "http://localhost:5000"]
      },
    },
  })
);

const isDev = process.env.NODE_ENV !== 'production';

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: isDev ? 100000 : 5000, // 100k in dev, 5000 in prod per 15 mins per IP
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many requests from this IP, please try again in a moment.',
  },
  skip: (req) => {
    // Skip webhooks
    if (req.path.includes('webhook')) return true;
    const authHeader = req.headers.authorization;
    const expectedSecret = process.env.CRON_SECRET_KEY;
    // Skip rate limiting if the request has the valid cron secret
    return Boolean(expectedSecret && authHeader === `Bearer ${expectedSecret}`);
  }
});
// Apply the rate limiter to all api requests
app.use('/api/', apiLimiter);

// ---- CORS ----
app.use(cors({
  origin: allowedOrigins,
  credentials: true,
  methods: "GET,POST,PUT,PATCH,DELETE,OPTIONS",
  allowedHeaders: "Content-Type,Authorization,ngrok-skip-browser-warning"
}));

app.use(express.json({ 
  limit: "50mb",
  verify: (req, res, buf) => {
    req.rawBody = buf.toString(); // Save raw string for webhook signature verification
  }
}));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));
app.use(cookieParser());

// ---- Attach io to req (SAFE) ----
app.use((req, res, next) => {
  try {
    req.io = getIO();
  } catch {
    req.io = null; // during boot
  }
  next();
});

// ---- Health check (Render) ----
app.get('/ping', (req, res) => {
  res.send('pong');
});

// ---- Database Pool & System Health (Monitoring / Load Testing) ----
app.get('/api/system/health', (req, res) => {
  try {
    const client = mongoose.connection.getClient();
    const topology = client?.topology;
    let totalConn = 'N/A';
    let availableConn = 'N/A';

    // Extract connection pool metrics from MongoDB driver topology if available
    if (topology?.s?.servers) {
      for (const server of topology.s.servers.values()) {
        if (server.pool) {
          totalConn = server.pool.totalConnectionCount ?? totalConn;
          availableConn = server.pool.availableConnectionCount ?? availableConn;
        }
      }
    } else if (topology?.s?.pool) {
      totalConn = topology.s.pool.totalConnectionCount ?? 'N/A';
      availableConn = topology.s.pool.availableConnectionCount ?? 'N/A';
    }

    const mem = process.memoryUsage();
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      db: {
        readyState: mongoose.connection.readyState, // 1 = connected
        host: mongoose.connection.host,
        name: mongoose.connection.name,
        pool: {
          totalConnections: totalConn,
          availableConnections: availableConn,
          activeCheckedOut: typeof totalConn === 'number' && typeof availableConn === 'number' ? totalConn - availableConn : 'N/A'
        }
      },
      mockPaymentsEnabled: process.env.MOCK_PAYMENTS === 'true',
      memory: {
        rssMB: Math.round(mem.rss / 1024 / 1024),
        heapUsedMB: Math.round(mem.heapUsed / 1024 / 1024),
        heapTotalMB: Math.round(mem.heapTotal / 1024 / 1024)
      }
    });
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message });
  }
});

// ---- Swagger API Docs ----
// Redirect /api-docs to /api-docs/ for consistent pathing
app.get('/api-docs', (req, res, next) => {
  if (!req.url.endsWith('/')) {
    return res.redirect(301, req.originalUrl + '/');
  }
  next();
});
app.use('/api-docs/', swaggerUi.serve, swaggerUi.setup(swaggerSpec));


// ---- Routes ----
app.post('/api/v1/webhook/razorpay', razorpayWebhook);
app.post('/api/webhook/razorpay', razorpayWebhook); // Fallback / alias route

app.use('/api/auth', authRoutes);
app.use('/api/user', userRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/merchant', merchantRoutes);
app.use('/api/deliveryRider', deliveryRiderRoutes);
app.use('/api/courier', courierOrderRoutes);
app.use('/api/cron', cronRoutes);
app.use('/api/map', mapRoutes);
app.use('/api/ota', otaRoutes);


app.get('/download', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.set('Vary', 'User-Agent');
  return res.redirect(302, resolveDownloadUrl(req.get('user-agent')));
});

app.get('/', (req, res) => {
  res.send('Backend is working!');
});

// Use error handler middleware at the end of the pipeline
app.use(errorHandler);

export default app;
