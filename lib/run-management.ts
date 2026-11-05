export function runRevision(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value<1 || value>2147483647) throw new Error('Refresh this run before changing it.');
  return value;
}
export function parseRunChange(value: unknown, deleting=false) {
  if (!value || typeof value!=='object' || Array.isArray(value)) throw new Error('Invalid run fields.');
  const body=value as Record<string,unknown>;
  if (Object.keys(body).some(key=>!(deleting?['revision']:['revision','name','input','notes']).includes(key))) throw new Error('Invalid run fields.');
  const revision=runRevision(body.revision);
  if (deleting) return {revision,name:'',input:'',notes:''};
  if (typeof body.name!=='string' || !body.name.trim() || Array.from(body.name.trim()).length>100) throw new Error('Use a run name of 1–100 characters.');
  if (typeof body.input!=='string' || Array.from(body.input).length>10000) throw new Error('Keep starting input within 10,000 characters.');
  if (typeof body.notes!=='string' || Array.from(body.notes.trim()).length>5000) throw new Error('Keep notes within 5,000 characters.');
  return {revision,name:body.name.trim(),input:body.input,notes:body.notes.trim()};
}
export function runChangeError(code?:string) {
  if(code==='40001')return {status:409,message:'This run changed. Close the editor and refresh before trying again.'};
  if(code==='55P03')return {status:409,message:'A step is running. Wait for it to finish before changing this run.'};
  if(code==='P0002')return {status:404,message:'This run is no longer available.'};
  if(code==='42501')return {status:403,message:'Superadmin access is required.'};
  return {status:400,message:'Could not change this run. Starting input can only change before execution.'};
}
