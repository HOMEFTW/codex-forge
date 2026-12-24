'use strict';
// Runs inside the account-bound native manager utility, on its existing RPC control.
function open({manager, assertCurrent}) {
  const check = async authorize => { assertCurrent(); if (await authorize() !== true) throw Error('Title task retired'); assertCurrent(); };
  return {
    async prepare({threadId, provisional, retry}, authorize) {
      await check(authorize);
      // Raw web thread/start does not populate the manager's conversation cache.
      // The native conditional title writer needs that cache even for an empty title.
      await manager.threadStore.hydrateActiveThread(threadId);
      await check(authorize);
      const metadata = await manager.getCachedConversationMetadata(threadId);
      if (!metadata) return null;
      if (retry) return metadata.title === provisional
        ? {expectedTitle:provisional,cwd:metadata.cwd,serviceName:metadata.serviceName} : null;
      if (metadata.title) return null;
      await check(authorize);
      const outcome = await manager.setThreadTitle(threadId, provisional, {onlyIfUntitled:true,persist:false});
      if (outcome !== true && outcome !== 'applied') return null;
      return {expectedTitle:provisional,cwd:metadata.cwd,serviceName:metadata.serviceName};
    },
    async commit({threadId, title, expectedTitle, retry}, authorize) {
      await check(authorize);
      const outcome = await manager.setThreadTitle(threadId, title, {
        expectedTitle,requireAcknowledgement:true,...(retry ? {expectedServerTitles:[expectedTitle]} : {})
      });
      return outcome === true || outcome === 'applied';
    },
  };
}
module.exports = {open};
