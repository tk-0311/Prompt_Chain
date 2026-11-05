import { requireSuperadmin,checkOrigin,readJson,HttpError,json,errorResponse } from '@/lib/server';
import { uuidPattern } from '@/lib/domain';
export async function POST(request:Request){
  try{
    checkOrigin(request);const {client}=await requireSuperadmin();const body=await readJson(request);
    if(!body||typeof body!=='object'||Array.isArray(body)||typeof body.draftId!=='string'||!uuidPattern.test(body.draftId)||!Number.isInteger(body.index)||body.index<0||body.index>8)throw new HttpError(400,'Choose one of the saved captions.');
    const {data,error}=await client.rpc('publish_caption_choice',{draft_id:body.draftId,choice_index:body.index});
    if(error||!data)throw new HttpError(400,'This caption could not be published. Only the draft owner can publish it.');
    return json({id:data});
  }catch(error){return errorResponse(error);}
}
