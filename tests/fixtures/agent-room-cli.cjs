'use strict';

// Answers over Claude's local JSON protocol without contacting any provider.
const { randomUUID } = require('node:crypto');
const { createInterface } = require('node:readline');
const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log("--print --output-format --include-partial-messages --model <name> 'sonnet' --effort <grade> (low, high) --resume <id>");
  process.exit(0);
}
if (args.includes('--version')) { console.log('agent-room-fixture'); process.exit(0); }
const resumed = args.includes('--resume') ? args[args.indexOf('--resume') + 1] : '';
const id = resumed || randomUUID();
const send = value => process.stdout.write(JSON.stringify(value) + '\n');
const delta = text => send({ type: 'stream_event', session_id: id, event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } });
let reply, holdAfterApproval;
createInterface({ input: process.stdin }).on('line', line => {
  const frame = JSON.parse(line);
  if (frame.type === 'control_request') return send({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id } });
  if (frame.type === 'user') {
    const text = frame.message.content[0].text;
    const role = /\[(CLI-[AB])\]/.exec(text)?.[1] || 'unknown-role';
    reply = `${role} ${resumed ? 'resumed' : 'first'} result`;
    holdAfterApproval = text.includes('HOLD-AFTER-APPROVAL');
    delta(`${role} typing`);
    if (text.includes('HOLD-CLI')) return;
    if (text.includes('CLI-APPROVAL')) return send({ type: 'control_request', request_id: 'fixture-write', request: { subtype: 'can_use_tool', tool_use_id: 'fixture-tool', tool_name: 'Write', input: { file_path: 'local-fixture.txt' } } });
    setTimeout(() => finish(true), 500);
  }
  if (frame.type === 'control_response' && frame.response.request_id === 'fixture-write') {
    if (holdAfterApproval && frame.response.response.behavior === 'allow') delta(' approval received');
    else finish(frame.response.response.behavior === 'allow');
  }
});
function finish(allowed) {
  send({ type: 'result', subtype: 'success', session_id: id, result: reply, ...(allowed ? {} : { permission_denials: [{ tool_name: 'Write' }] }) });
}
