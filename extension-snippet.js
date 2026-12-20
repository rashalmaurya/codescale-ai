// ---- extension.js ----
const PromptForge = require('./promptforge');   // put promptforge.js next to extension.js

// Inside handleChatMessage(message, panel, state):
if (message.command === 'forgePrompt') {
  const opts = Object.assign({ target: 'codescale', lean: true, level: 'max' }, message.options, { content: message.content || '' });

  // Stage 1: rules. Instant, works offline.
  const rules = PromptForge.build(message.text, opts);
  panel.webview.postMessage({ command: 'forgePromptResult', mode: 'rules', result: rules });

  // Stage 2: AI polish through the same Groq client your chat already uses.
  try {
    const client = await getGroqClient();   // use whatever your chat handler calls to get the client
    const res = await client.chat.completions.create({
      model: TEXT_MODEL_ID,                 // your current text model id
      temperature: 0.3,
      messages: [{ role: 'user', content: PromptForge.metaPrompt(message.text, opts) }]
    });
    const prompt = PromptForge.finish(res.choices[0].message.content, opts);
    panel.webview.postMessage({ command: 'forgePromptResult', mode: 'ai', result: { prompt } });
  } catch (e) {
    // rules result already shown, so just keep it
  }
  return;
}

// ---- chat.html ----
// send:
vscodeApi.postMessage({ command: 'forgePrompt', text: userText, content: pastedCodeOrText, options: { target: 'codescale' } });
// receive (rules arrives first, ai replaces it):
window.addEventListener('message', e => {
  if (e.data.command === 'forgePromptResult' && e.data.result) {
    promptBox.value = e.data.result.prompt;
  }
});
