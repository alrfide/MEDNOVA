/** HTTP adapters kept thin: controllers translate request/response; services own rules. */
const sendError=(res,error)=>{const message=String(error?.message||'');const known=/(_INVALID|_REQUIRED)$/.test(message);return res.status(known?400:500).json({error:known?message:'INTERNAL_ERROR'});};
export function createProductController(service){return {list:async(req,res)=>{try{res.json({items:await service.list(req.query)});}catch(e){sendError(res,e);}},create:async(req,res)=>{try{res.status(201).json({item:await service.create(req.body)});}catch(e){sendError(res,e);}}};}
export function createWarehouseController(service){return {list:async(_req,res)=>{try{res.json({items:await service.list()});}catch{res.status(500).json({error:'INTERNAL_ERROR'});}}};}
