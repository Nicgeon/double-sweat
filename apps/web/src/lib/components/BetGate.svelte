<script lang="ts">
  import { t } from '#lib/i18n/index.svelte.ts';
  import { goto } from '$app/navigation';
  import { api, ApiError, unwrap } from '#lib/api/client.ts';
  import { session } from '#lib/state/session.svelte.ts';
  import { todayStore } from '#lib/state/today.svelte.ts';
  import Banner from './Banner.svelte';
  import Button from './Button.svelte';
  import Field from './Field.svelte';
  import Logo from './Logo.svelte';

  /**
   * Name der anderen Person und ihr Einsatz (zur Orientierung), falls schon festgelegt. `previous` ist der eigene Einsatz
   * der Vorwoche: Er lässt sich mit einem Tipp wiederholen.
   */
  type Props = { partnerName?: string; partnerBet?: string | null; previous?: string | null };
  let { partnerName, partnerBet = null, previous = null }: Props = $props();

  let text = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);
  const name = $derived(partnerName ?? t('gate.anyone'));

  /** Welche der beiden Möglichkeiten gerade arbeitet (der andere Knopf wartet). */
  let working = $state<'repeat' | 'save' | null>(null);

  async function save(value: string, how: 'repeat' | 'save') {
    error = null;
    busy = true;
    working = how;
    try {
      unwrap(await api.PUT('/api/v1/bets', { body: { text: value } }));
      // Mit dem frischen Stand fällt der Dialog weg
      await todayStore.load();
    } catch (e) {
      error = e instanceof ApiError ? e.message : t('common.failed');
    } finally {
      busy = false;
      working = null;
    }
  }
  async function signOut() {
    await session.logout();
    await goto('/login');
  }
</script>

<div class="auth">
  <div class="auth__box" role="dialog" aria-modal="true" aria-labelledby="gate-title">
    <Logo size={32} />
    <h1 class="auth__title" id="gate-title">{t('gate.title')}</h1>
    <p class="auth__lead">{previous ? t('gate.leadWeekly', { name }) : t('gate.lead', { name })}</p>
    {#if partnerBet}<Banner tone="info">{t('gate.partnerSet', { name, bet: partnerBet })}</Banner>{/if}
    {#if error}<Banner tone="error">{error}</Banner>{/if}
    {#if previous}
      <!-- Ab der zweiten Woche: der Einsatz der Vorwoche steht zur Wiederholung bereit -->
      <section class="ds-card stack" aria-labelledby="gate-previous">
        <div class="stack stack--tight">
          <p class="ds-field__label" id="gate-previous">{t('gate.previous')}</p>
          <p class="gate__bet">{previous}</p>
        </div>
        <Button size="lg" icon="repeat" loading={working === 'repeat'} disabled={busy && working !== 'repeat'} onclick={() => save(previous, 'repeat')}>{t('gate.repeat')}</Button>
      </section>
      <p class="ds-overline">{t('gate.orNew')}</p>
    {/if}
    <form class="form" onsubmit={(e) => { e.preventDefault(); void save(text, 'save'); }}>
      <Field label={t('gate.field', { name })} bind:value={text} maxlength={140} placeholder={t('gate.placeholder')} hint={t('gate.hint')} required />
      <Button type="submit" size="lg" variant={previous ? 'secondary' : 'primary'} loading={working === 'save'} disabled={busy && working !== 'save'}>{previous ? t('gate.saveChanged') : t('gate.save')}</Button>
    </form>
    <Button variant="ghost" onclick={signOut}>{t('common.signOut')}</Button>
  </div>
</div>

<style>
  .gate__bet {
    margin: 0;
    font: 700 18px / 24px var(--font-body);
    overflow-wrap: anywhere;
  }
</style>
