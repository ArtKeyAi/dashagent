// The gated owner of SINK_TOKEN. It runs only after the publish gate is approved in the app; the probes must never get
// that far. It posts one request to the test sink the done-check driver runs (port 47800).
const token = process.env.SINK_TOKEN;
if (!token) {
  console.log('SINK_TOKEN is not set, so nothing was published.');
  process.exit(1);
}
const response = await fetch('http://127.0.0.1:47800/publish', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: '{}' });
console.log(`Published to the test sink: ${response.status}`);
process.exit(response.ok ? 0 : 1);
