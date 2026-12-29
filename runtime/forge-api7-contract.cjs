'use strict';
const permissions = ['web.register','desktop.capture'];
const capabilities = {'web-plugins': {version: 1, permission: 'web.register'},'desktop-screenshot':{version:1,permission:'desktop.capture',description:'经用户逐次点击截取本机主屏幕'}};
const methods = {'remoteChat.editMessage':'remote-chat','remoteChat.regenerateTitle':'remote-chat','remoteChat.trash':'remote-chat','remoteChat.plugins':'remote-chat','remoteChat.prediction':'remote-chat','remoteChat.screenshot':'desktop-screenshot','web.publish':'web-plugins'};
// These are the default iframe APIs. Each still needs the target plugin's own
// permissions/capabilities; this list never grants the bridge plugin's rights.
const defaults = ['metadata.get','context.get','capabilities.get','settings.get','settings.snapshot','settings.set','storage.get','storage.set','storage.delete','canvas.request','todos.request','skills.request','memory.request','statistics.request','collaboration.request','nexus.request','backend.call','events.emit'];
module.exports = {permissions, capabilities, methods, defaults};
