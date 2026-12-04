const express=require('express'),h=require('../access/http');const {fail}=require('./policy');
const {createRateLimit}=require('../middlewares/api-rate-limit');
const router=express.Router();router.use(h.auth);router.use(createRateLimit({limit:120,windowMs:60000,keyFor:req=>String(req.user.id)}));
router.use((req,res,next)=>{if(process.env.HDWORK2_OPERATIONS_ENABLED!=='true'||process.env.HDWORK2_AUTH_V2!=='true'||process.env.DB_NAME!=='hdwork2')return res.status(503).json({success:false,message:'Workflow belum diaktifkan'});next();});
let live,exportService;
const pool=()=>require('../config/operational-pools').getReadPool();
const writePool=()=>require('../config/operational-pools').getWritePool();
const read=bimaService=>require('./read').reader(pool(),bimaService);
const wrap=fn=>async(req,res)=>{try{await fn(req,res);}catch(e){if(res.headersSent)return res.destroy();const code=[400,401,403,404,409,429].includes(e.statusCode)?e.statusCode:503;res.status(code).json({success:false,message:e.publicMessage|| (code===429?'Dua export/koneksi sedang berjalan. Coba lagi nanti.':code===409?'Order sudah berubah atau tindakan tidak sesuai. Muat ulang.':({400:'Identifier atau parameter pekerjaan tidak valid',401:'Sesi telah berakhir',403:'Anda tidak berwenang mengakses pekerjaan ini',404:'Order tidak ditemukan dalam modul yang diizinkan',503:'Layanan pekerjaan belum tersedia. Coba kembali.'}[code]))});}};
const exporter=()=>exportService||=(require('./export').createExporter({pool:pool(),authenticate:token=>h.service().me(token)}));
let chatRoutes;router.use('/chat',(req,res,next)=>{chatRoutes||=require('../chat/routes').createRoutes({http:h});return chatRoutes(req,res,next);});
let assistantRoutes;router.use('/assistant',(req,res,next)=>{if(!process.env.HDWORK2_ASSISTANT_DIRECTORY)return res.status(503).json({message:'Tanya Yanto belum dikonfigurasi.'});assistantRoutes||=require('../assistant/routes').createRoutes({http:h});return assistantRoutes(req,res,next);});
let systemRoutes;router.use('/system',(req,res,next)=>{systemRoutes||=require('../system/routes').createRoutes({http:h});return systemRoutes(req,res,next);});
const courierManagement=require('../courier/management').createManagement({readPool:pool,writePool});
const courierRoute=fn=>wrap(async(req,res)=>{
 if(req.user.role!=='SUPER_ADMIN')throw fail(403);
 if(process.env.HDWORK2_COURIER_MANAGEMENT_ENABLED!=='true')throw fail(503,'Pengelolaan Courier belum diaktifkan.');
 res.json(await fn(req));
});
router.get('/courier/status',courierRoute(()=>courierManagement.status()));
router.get('/courier/:direction/queue',courierRoute(req=>courierManagement.list(req.params.direction,req.query)));
router.get('/courier/:direction/queue/:id',courierRoute(req=>courierManagement.detail(req.params.direction,req.params.id)));
for(const preview of [true,false])router.post('/courier/:direction/'+(preview?'impact':'actions'),courierRoute(req=>{
 h.csrf(req,req.sessionToken);
 return courierManagement.act(req.params.direction,req.body,{...req.user,sessionToken:req.sessionToken},{preview});
}));
let vlanRoutes;router.use('/vlan',(req,res,next)=>{vlanRoutes||=require('../vlan/routes').createRoutes({http:h,readPool:pool,writePool});return vlanRoutes(req,res,next);});
router.get('/orders/:id/vlan-format',wrap(require('../vlan/routes').formatHandler({readOrder:(id,user)=>read().detail(id,user),readPool:pool})));
router.get('/b2c/readiness',wrap(async(req,res)=>{if(!['SUPER_ADMIN','ADMIN'].includes(req.user.role))throw fail(403);if(process.env.HDWORK2_SYSTEM_MONITORING_ENABLED!=='true')return res.json({success:true,configured:false,readyForControlledTest:false,liveVerified:false,reason:'MONITORING_NOT_ENABLED'});res.json({success:true,...await require('./b2c-readiness').snapshot({pool:pool(),writerAvailable:require('../config/operational-pools').status().write})});}));
router.get('/orders',wrap(async(req,res)=>res.json({success:true,...await read(req.app.locals.bimaService).list(req.query,req.user)})));
const notes=()=>require('./order-notes').createNotes({readPool:pool(),writePool:{getConnection:()=>writePool().getConnection()}});
router.get('/order-notes',wrap(async(req,res)=>res.json({success:true,...await notes().list(req.query.ids,req.user)})));
router.post('/orders/:id/hd-note',wrap(async(req,res)=>{h.csrf(req,req.sessionToken);res.json(await notes().save(req.params.id,req.sessionToken,req.user,req.body));}));
router.post('/orders',wrap(async(req,res)=>{h.csrf(req,req.sessionToken);throw fail(403,'Order baru hanya melalui Telegram');}));
router.get('/orders/:id',wrap(async(req,res)=>res.json({success:true,...await read().detail(req.params.id,req.user,Number(req.query.page||1))})));
router.post('/orders/:id/actions',wrap(async(req,res)=>{h.csrf(req,req.sessionToken);if(req.user.username==='trial_yanto'){if(!require('./testing-solver-scope').configuration())throw fail(403);return res.json(await require('../config/testing-solver-runtime').act(req.sessionToken,req.user,req.params.id,req.body));}res.json(await require('./mutate').act(writePool(),req.sessionToken,req.user.id,req.params.id,req.body));}));
router.get('/overview',wrap(async(req,res)=>{const result=await require('./read').readTx(pool(),async c=>{const r=require('./read').reader(c);const [tial,logic]=await Promise.all(['TIAL','LOGIC'].map(area=>r.recap({area},req.user)));return {TIAL:tial.data,LOGIC:logic.data,all:require('./statistics').combine(tial.data,logic.data)};});res.json({success:true,...result});}));
router.get('/recap',wrap(async(req,res)=>res.json({success:true,...await read().recap(req.query,req.user)})));
router.get('/recap/chart',wrap(async(req,res)=>{
 res.set('Cache-Control','private, no-store');
 res.json(await require('./recap-chart').recapChart(pool(),req.query,req.user));
}));
router.post('/recap/chart/export',wrap(async(req,res)=>{
 h.csrf(req,req.sessionToken);
 const file=await require('./recap-chart-export').chartWorkbook(req.body,req.user);
 res.set('Cache-Control','private, no-store');
 res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
 res.attachment('hdwork-grafik.xlsx').send(file);
}));
router.get('/recap/performance-sync',wrap(async(req,res)=>{
 if(process.env.HDWORK2_PERFORMANCE_SYNC_ENABLED!=='true')throw fail(404);
 res.set('Cache-Control','private, no-store');
 res.json(await require('./read').readTx(pool(),connection=>require('../performance-sync/admin').monitoring(connection,req.user)));
}));
router.post('/recap/performance-sync/:action',wrap(async(req,res)=>{
 h.csrf(req,req.sessionToken);
 if(process.env.HDWORK2_PERFORMANCE_SYNC_ENABLED!=='true')throw fail(404);
 res.json(await require('../performance-sync/admin').change(writePool(),req.user,req.sessionToken,req.params.action,req.body));
}));
const legacySync=require('../performance-sync/legacy');
router.get('/recap/performance-sync/legacy',wrap(async(req,res)=>{
 if(!legacySync.enabled())throw fail(404);
 require('../system/policy').admin(req.user,true);
 res.set('Cache-Control','private, no-store');
 res.json(await require('./read').readTx(pool(),connection=>legacySync.monitoring(connection,req.user)));
}));
router.post('/recap/performance-sync/legacy/:action',wrap(async(req,res)=>{
 h.csrf(req,req.sessionToken);
 if(!legacySync.enabled())throw fail(404);
 require('../system/policy').admin(req.user,true);
 res.json(await legacySync.change(writePool(),req.user,req.sessionToken,req.params.action,req.body));
}));
router.get('/recap/performance',wrap(async(req,res)=>res.json(
 await require('./hd-performance').performance(pool(),req.query,req.user)
)));
router.post('/recap/performance/weights',wrap(async(req,res)=>{
 h.csrf(req,req.sessionToken);
 require('../system/policy').admin(req.user);
 res.json(await require('./hd-performance').saveWeights(writePool(),req.user,req.sessionToken,req.body));
}));
router.get('/people',wrap(async(req,res)=>res.json({success:true,...await read().people(req.user,Number(req.query.page||1))})));
router.get('/events',wrap(async(req,res)=>{live||=(require('./live').createLive({pool:pool(),authenticate:token=>h.service().me(token)}));live.open(req,res,req.user,req.sessionToken);}));
router.post('/exports',wrap(async(req,res)=>{h.csrf(req,req.sessionToken);res.json({success:true,...exporter().ticket(req.body,req.user,req.sessionToken)});}));
router.get('/exports/:id',wrap(async(req,res)=>exporter().download(req.params.id,req.user,req.sessionToken,res)));
router.get('/exports/:id/status',wrap(async(req,res)=>res.json({success:true,...exporter().status(req.params.id,req.user,req.sessionToken)})));
router.post('/exports/:id/cancel',wrap(async(req,res)=>{if(req.user.role==='SHOW_ONLY')throw fail(403);h.csrf(req,req.sessionToken);exporter().cancel(req.params.id,req.user,req.sessionToken);res.json({success:true});}));
module.exports=router;
