// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ lookupInContext: vi.fn() }));
vi.mock('@/services/dictionaries/contextDictionary', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/dictionaries/contextDictionary')>()),
  lookupInContext: mocks.lookupInContext,
}));
import { canAskAIForHint, hintFromAI } from '@/services/vocabulary/hintSources';
import { useCustomDictionaryStore } from '@/store/customDictionaryStore';
import { useCustomTranslatorStore } from '@/store/customTranslatorStore';
import type { CustomTranslator } from '@/types/translation';

const llm = (id: string): CustomTranslator => ({
  id,
  type: 'openai-compatible',
  name: id,
  baseUrl: 'https://llm.example.com/v1',
  model: 'm',
  addedAt: 1,
  updatedAt: 1,
});

describe('a vocabulary hint from AI', () => {
  beforeEach(() => {
    mocks.lookupInContext.mockReset().mockResolvedValue({ definition: 'edge of a river' });
    useCustomTranslatorStore.setState({ translators: [llm('a'), llm('b')], loaded: true });
  });

  it.each(['a', 'b'])("asks the Context Dictionary's service (%s)", async (id) => {
    useCustomDictionaryStore.getState().setContextTranslatorId(id);
    expect(await canAskAIForHint()).toBe(true);
    const hint = await hintFromAI('bank', undefined, 'en', 'en', new AbortController().signal);
    expect(hint).toBe('edge of a river');
    expect(mocks.lookupInContext.mock.calls.map(([service]) => service.id)).toEqual([id]);
  });

  it('falls back to the first own service when the saved choice is gone', async () => {
    useCustomDictionaryStore.getState().setContextTranslatorId('readest-cloud');
    expect(await canAskAIForHint()).toBe(true);
    const hint = await hintFromAI('bank', undefined, 'en', 'en', new AbortController().signal);
    expect(hint).toBe('edge of a river');
    expect(mocks.lookupInContext.mock.calls.map(([service]) => service.id)).toEqual(['a']);
  });
});
