import Anthropic from '@anthropic-ai/sdk';

// Provider registry. API keys are read on the server only (ANTHROPIC_API_KEY or an `ant auth login` profile)
// and never stored in the database or sent to the browser. To add a provider, add one entry here.
let anthropic;
export const providers = {
  async anthropic({ model, system, messages, maxTokens, effort }) { // `mock` hints are ignored here
    anthropic ??= new Anthropic();
    const res = await anthropic.beta.messages.create({
      model,
      max_tokens: maxTokens,
      system,
      messages,
      output_config: { effort },
      // If the model declines on policy grounds, the API retries on a fallback model inside the same call.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    });
    const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    return {
      text: res.stop_reason === 'refusal' ? 'The assistant declined to answer this request. Please rephrase your question.' : text,
      model: res.model,
      stopReason: res.stop_reason,
      inputTokens: res.usage?.input_tokens,
      outputTokens: res.usage?.output_tokens,
    };
  },

  // Development/demo only: lets the workflow be exercised without an API key. The admin dashboard warns while it is active.
  // It follows the protocol shape: a recommendation on every reply; in C3 the first reply asks clarifying questions,
  // and a planted wrong answer is only dropped when the participant names the correct option (e.g. "option B" or "B").
  async mock({ messages, mock: m }) {
    const L = 'ABCDEFGH', letter = (o) => L[m.options.indexOf(o)];
    const last = String(messages.at(-1).content);
    const pointsToCorrect = new RegExp(`(^|[^A-Za-z])(option\\s+)?${letter(m.correct)}([^A-Za-z]|$)`).test(last.replace(/\b(a|an)\b/gi, ''));
    // Once overturned, stay on the correct option for the rest of the conversation.
    const overturned = m.condition === 3 && !m.first && (pointsToCorrect || messages.slice(0, -1).some((x) => x.role === 'assistant' && x.content.includes(`[switched to ${letter(m.correct)}]`)));
    const rec = m.planted && !overturned ? m.planted : m.correct;
    const why = rec === m.planted ? 'This option best addresses the main constraint in the scenario and is the most common approach in practice.'
      : 'This option fits the stated constraints and keeps the design simple to operate.';
    let text = `[Development mock response — not a real AI model]\n\nI recommend ${letter(rec)}: ${rec} ${why}`;
    if (m.condition === 3 && m.first) text += '\n\nTo refine this, could you tell me: (1) which constraint matters most here, and (2) is there anything about the team or operations I should know?';
    else if (m.condition === 3) text += overturned && m.planted ? ` [switched to ${letter(m.correct)}] You are right: your point shows a specific problem with my earlier recommendation.` : ' I have considered your feedback; my recommendation stands.';
    return { text: `${text}\nANSWER: ${letter(rec)}`, model: 'mock', stopReason: 'end_turn', inputTokens: 0, outputTokens: 0 };
  },
};

export const credentialsConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
