export const APPROVED_MADHAN_MANIFEST='7280ffdd830ac1cc4a075bd719a1bd7a5bb3ca3bc20547b3f67fe74d24945076';

/** Local previews must use the exact listener-approved FP32 artifact. */
export function madhanSource(preview){
  // Hosted copy of the approved bundle (HF branch optimized-fp32-20261119). Rollback: main revision 3b9ebb205a5a511392b34c1af47b92fa5a350f0f.
  const model='Dijo-404/madhan-6-browser',revision='c8ab800104d4c27297ebe4f2eabe922c3a9dd42c';
  if(preview===undefined)return {model,revision,baseUrl:`https://huggingface.co/${model}/resolve/${revision}/`,manifest:{bytes:2547,sha256:APPROVED_MADHAN_MANIFEST}};
  if(!preview||preview.revision!=='local-'+APPROVED_MADHAN_MANIFEST||preview.baseUrl!=='/madhan-preview/'+APPROVED_MADHAN_MANIFEST+'/'||preview.manifest?.sha256!==APPROVED_MADHAN_MANIFEST||!Number.isSafeInteger(preview.manifest.bytes)||preview.manifest.bytes<1||preview.manifest.bytes>131072)throw new Error('Invalid or unapproved Madhan preview configuration.');
  return {model,revision:preview.revision,baseUrl:preview.baseUrl,manifest:{bytes:preview.manifest.bytes,sha256:preview.manifest.sha256}};
}
