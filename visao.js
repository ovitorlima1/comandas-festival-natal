// Leitura do número da comanda com Claude (visão). Opcional: só ativa com ANTHROPIC_API_KEY.
import Anthropic from '@anthropic-ai/sdk';

const MODELO = process.env.CLAUDE_MODEL || 'claude-opus-5-5';
const DIGITOS = Number(process.env.DIGITOS_COMANDA || 10);

export const visaoAtiva = !!process.env.ANTHROPIC_API_KEY;
const client = visaoAtiva ? new Anthropic() : null;

const PROMPT = `Esta é a foto de um cartão de comanda de evento. No cartão há uma etiqueta amarela com o número da comanda impresso (normalmente ${DIGITOS} dígitos).
Leia esse número com atenção, dígito por dígito. Ignore qualquer outro número do cartão (valores em R$, versículos, códigos pequenos como "K1825K").
Responda SOMENTE com os dígitos do número, sem espaços nem pontuação. Se não for possível ler com segurança, responda apenas: ILEGIVEL`;

export async function lerNumeroComIA(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp|gif));base64,(.+)$/.exec(dataUrl || '');
  if (!m) throw new Error('Imagem inválida.');
  const [, mediaType, data] = m;

  const response = await client.beta.messages.create({
    model: MODELO,
    max_tokens: 2000,
    output_config: { effort: 'low' },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: mediaType, data } },
        { type: 'text', text: PROMPT },
      ],
    }],
  });

  if (response.stop_reason === 'refusal') return { numero: null, certeza: false };
  const texto = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
  const digitos = texto.replace(/\D/g, '');
  if (!digitos || /ILEGIVEL/i.test(texto)) return { numero: null, certeza: false };
  return { numero: digitos, certeza: digitos.length === DIGITOS };
}
