import { withStudioTelemetry } from '@/lib/telemetry';
import { requireSuperadmin,errorResponse } from '@/lib/server';
import { savedImagesResponse } from '@/lib/storage/saved-images';
async function GETHandler(request:Request){
  try{const {client,user}=await requireSuperadmin();return savedImagesResponse(request,client,user.id);}
  catch(error){return errorResponse(error);}
}

export const GET = withStudioTelemetry('studio.saved-images', 'GET', 'request', GETHandler);
