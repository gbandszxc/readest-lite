/**
 * Built-in AI context dictionary (#5544).
 *
 * Explains the selection as it is used in its passage, through one of the
 * user's own OpenAI-compatible custom translators. With none configured, the
 * provider is unsupported (its card hidden).
 */
import i18n from '@/i18n/i18n';
import { getTargetLang } from '@/utils/misc';
import { findTranslationPrompt, getLLMTranslators } from '@/store/customTranslatorStore';
import { parseNoteMarkdown } from '@/app/reader/utils/noteMarkdown';
import { useCustomDictionaryStore } from '@/store/customDictionaryStore';
import type { CustomTranslator } from '@/types/translation';
import type { DictionaryProvider } from '../types';
import { BUILTIN_PROVIDER_IDS } from '../types';
import { IncompleteEntryError, lookupInContext, type ContextEntry } from '../contextDictionary';

const _ = (key: string, options?: Record<string, string>) =>
  i18n.t(key, { defaultValue: key, ...options });

/**
 * The AI services X-Ray and the Context Dictionary can ask: the reader's own
 * configured OpenAI-compatible translators.
 */
export const getAIServices = (): { id: string; name: string }[] =>
  getLLMTranslators().map(({ id, name }) => ({ id, name }));

/**
 * The service a feature asks: the reader's choice, or else their own first
 * one. Settings from before X-Ray had a choice hold only the Context
 * Dictionary's, which X-Ray asked too.
 */
export const getAIService = (feature: 'xray' | 'dictionary') => {
  const services = getAIServices();
  const { contextTranslatorId, xrayTranslatorId } = useCustomDictionaryStore.getState().settings;
  return (
    (feature === 'xray' && services.find((s) => s.id === xrayTranslatorId)) ||
    services.find((s) => s.id === contextTranslatorId) ||
    services[0]
  );
};

/**
 * Chooses the Context Dictionary's service and leaves X-Ray on the one it asks.
 * X-Ray's is saved here, not by a migration on load: sync would send that over
 * a choice made on another device.
 */
export const chooseContextService = (id: string) => {
  const xrayTranslatorId = getAIService('xray')?.id;
  const { setContextTranslatorId, setContextOptions } = useCustomDictionaryStore.getState();
  setContextTranslatorId(id);
  setContextOptions({ xrayTranslatorId });
};

/** The AI that X-Ray and the Context Dictionary ask, ready for a request. */
export const getAITranslator = async (
  feature: 'xray' | 'dictionary',
): Promise<CustomTranslator | undefined> => {
  const id = getAIService(feature)?.id;
  return getLLMTranslators().find((t) => t.id === id);
};

/** Whether X-Ray and the Context Dictionary have an AI to ask. */
export const isAIAvailable = (): boolean => getAIServices().length > 0;

const append = (parent: HTMLElement, tag: string, className: string, text: string) => {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  parent.append(el);
  return el;
};

const renderEntry = (container: HTMLElement, word: string, entry: ContextEntry) => {
  const hgroup = document.createElement('hgroup');
  append(hgroup, 'h1', 'text-lg font-bold', entry.headword || word);
  const meta = [entry.pronunciation, entry.grammar].filter(Boolean).join(' · ');
  if (meta) append(hgroup, 'p', 'text-sm italic not-eink:opacity-75', meta);
  container.append(hgroup);

  if (entry.markdown !== undefined) {
    const content = append(
      container,
      'div',
      'prose theme-dark:prose-invert max-w-none text-inherit text-[length:inherit] mt-2 ' +
        '[&_h1]:text-lg [&_h2]:text-base [&_h3]:text-base [&_h4]:text-base ' +
        '[&_h1]:my-3 [&_h2]:my-3 [&_h3]:my-3 [&_h4]:my-3 [&_p]:my-2',
      '',
    );
    content.innerHTML = parseNoteMarkdown(entry.markdown);
    return;
  }

  append(container, 'p', 'mt-2 font-medium', entry.definition);
  if (entry.explanation) append(container, 'p', 'mt-2', entry.explanation);

  if (entry.examples.length) {
    append(container, 'h2', 'text-base font-semibold mt-4', _('Examples'));
    const ul = append(container, 'ul', 'list-disc ps-6', '');
    for (const { sentence, explanation } of entry.examples) {
      const li = append(ul, 'li', 'mt-1', '');
      append(li, 'span', 'italic', sentence);
      if (explanation) append(li, 'span', 'not-eink:opacity-75', ` — ${explanation}`);
    }
  }
  if (entry.synonyms.length) {
    append(container, 'h2', 'text-base font-semibold mt-4', _('Synonyms'));
    const ul = append(container, 'ul', 'list-disc ps-6', '');
    for (const { phrase, nuance } of entry.synonyms) {
      const li = append(ul, 'li', 'mt-1', '');
      append(li, 'span', 'font-medium', phrase);
      if (nuance) append(li, 'span', 'not-eink:opacity-75', ` — ${nuance}`);
    }
  }
};

export const contextProvider: DictionaryProvider = {
  id: BUILTIN_PROVIDER_IDS.context,
  kind: 'builtin',
  label: 'Context Dictionary',
  async lookup(word, ctx) {
    const translator = await getAITranslator('dictionary');
    if (!translator) return { ok: false, reason: 'unsupported' };
    const { selection } = ctx;
    const settings = useCustomDictionaryStore.getState().settings;
    const savedPrompt = settings.contextPromptId
      ? findTranslationPrompt(settings.contextPromptId)
      : undefined;
    const systemPrompt =
      settings.contextPromptId === 'custom'
        ? settings.contextSystemPrompt
        : savedPrompt && !savedPrompt.deletedAt
          ? savedPrompt.systemPrompt
          : undefined;
    try {
      const entry = await lookupInContext(
        translator,
        {
          text: word,
          before: selection?.before ?? '',
          after: selection?.after ?? '',
          sourceLang: ctx.lang,
          targetLang: selection?.targetLang || getTargetLang(),
          bookTitle: selection?.bookTitle,
          bookAuthor: selection?.bookAuthor,
        },
        ctx.signal,
        {
          systemPrompt,
          maxOutputTokens: settings.contextMaxOutputTokens,
          onUpdate: (entry) => {
            if (ctx.signal.aborted) return;
            ctx.container.replaceChildren();
            renderEntry(ctx.container, word, entry);
            ctx.onUpdate?.();
          },
        },
      );
      // A cache hit resolves without looking at the signal; once cancelled,
      // the container belongs to the next lookup.
      if (ctx.signal.aborted) return { ok: false, reason: 'error', message: 'aborted' };
      ctx.container.replaceChildren();
      renderEntry(ctx.container, word, entry);
      return { ok: true, headword: entry.headword || word, sourceLabel: translator.name };
    } catch (err) {
      if (ctx.signal.aborted) return { ok: false, reason: 'error', message: 'aborted' };
      // Registered messages (e.g. the on-device ones) are translated.
      const message = _(err instanceof Error ? err.message : String(err));
      if (err instanceof IncompleteEntryError) {
        // Keep the part that arrived before the stream ended, marked as cut off.
        append(
          ctx.container,
          'p',
          'mt-2 text-sm text-error',
          _('The answer is incomplete: {{message}}', { message }),
        );
        return { ok: true, headword: word, sourceLabel: translator.name };
      }
      // Unlike a dictionary miss, a failed AI request (bad key, quota, model
      // name) is something the user has to fix, so it stays visible.
      ctx.container.replaceChildren();
      append(
        ctx.container,
        'p',
        'text-sm text-error',
        _('Context Dictionary failed: {{message}}', { message }),
      );
      return { ok: true, headword: word, sourceLabel: translator.name };
    }
  },
};
