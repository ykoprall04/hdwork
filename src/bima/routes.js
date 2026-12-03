'use strict';

const express = require('express');
const {timingSafeEqual} = require('node:crypto');
const {createCoordinator} = require('./coordinator');
const {createStore} = require('./store');

const enabled = (env = process.env) => env.HDWORK2_BIMA_ENABLED === 'true';
const available = (env = process.env) => env.HDWORK2_OPERATIONS_ENABLED === 'true' &&
  env.HDWORK2_AUTH_V2 === 'true' && env.HDWORK2_AUTH_ONLY !== 'true' &&
  env.HDWORK2_LOCAL_READ_ONLY !== 'true' && env.DB_NAME === 'hdwork2' &&
  (!env.HDWORK2_SERVICE_AUTH_POLICY || (env.HDWORK2_SERVICE_AUTH_POLICY === 'operational-write' &&
    env.HDWORK2_SERVICE_AUTH_APPROVED === 'true'));
const capable = (env = process.env) => enabled(env) && available(env);

function service() {
  return createCoordinator(createStore({
    readPool: () => require('../config/operational-pools').getReadPool(),
    writePool: () => require('../config/operational-pools').getWritePool()
  }));
}

function requireAdmin(user) {
  if (user?.role !== 'SUPER_ADMIN') throw Object.assign(Error('BIMA_FORBIDDEN'), {statusCode: 403});
}

function response(fn) {
  return async (req, res) => {
    try { res.json({success: true, ...await fn(req)}); }
    catch (error) {
      const status = [400,403,404,409].includes(error.statusCode) ? error.statusCode : 503;
      res.status(status).json({success: false, message: error.publicMessage || 'Permintaan BIMA tidak dapat diproses.'});
    }
  };
}

function adminRoutes(coordinator, http, env) {
  const router = express.Router();
  router.use(http.auth);
  router.use((req,res,next) => {
    try { requireAdmin(req.user); } catch { return res.status(403).json({success:false,message:'Akses Super Admin diperlukan.'}); }
    if (!enabled(env)) return res.sendStatus(404);
    next();
  });
  router.get('/', response(() => coordinator.status()));
  router.post('/settings', response(req => {
    http.csrf(req, req.sessionToken);
    return coordinator.configure(req.body);
  }));
  router.post('/:action', response(req => {
    http.csrf(req, req.sessionToken);
    return coordinator.request(req.params.action);
  }));
  return router;
}

function authorizeRunner(req, token) {
  if (!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress) ||
      req.headers.origin || typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return false;
  const provided = req.headers.authorization;
  return typeof provided === 'string' && /^Bearer [a-f0-9]{64}$/.test(provided) &&
    timingSafeEqual(Buffer.from(provided.slice(7)), Buffer.from(token));
}

function runnerRoutes(coordinator, env) {
  const router = express.Router();
  router.use((req,res,next) => {
    res.set('Cache-Control','no-store');
    if (!enabled(env)) return res.sendStatus(404);
    if (!authorizeRunner(req, env.HDWORK2_BIMA_RUNNER_TOKEN)) return res.sendStatus(403);
    next();
  });
  router.use(express.json({limit: '4mb'}));
  router.post('/v1/poll', response(req => coordinator.poll(req.body)));
  router.post('/v1/finish', response(req => coordinator.finish(req.body)));
  router.use((_req,res) => res.sendStatus(404));
  return router;
}

module.exports = {capable, service, adminRoutes, runnerRoutes, requireAdmin, authorizeRunner};
