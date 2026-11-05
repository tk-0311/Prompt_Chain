import { requireSuperadmin,errorResponse } from '@/lib/server';
import { savedImagesResponse } from '@/lib/storage/saved-images';
export async function GET(request:Request){
  try{const {client,user}=await requireSuperadmin();return savedImagesResponse(request,client,user.id);}
  catch(error){return errorResponse(error);}
}
