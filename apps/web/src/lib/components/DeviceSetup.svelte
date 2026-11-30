<script lang="ts">
  import { t } from '#lib/i18n/index.svelte.ts';
  import { onMount } from 'svelte';
  import { HealthConnect, type PushDistributor } from '#lib/native/plugins.ts';
  import { healthStore } from '#lib/state/health.svelte.ts';
  import { onboarding } from '#lib/state/onboarding.svelte.ts';
  import { deviceLabel, togglePushState } from '#lib/util/push.ts';
  import Banner from './Banner.svelte';
  import Button from './Button.svelte';
  import Icon from './Icon.svelte';
  import Logo from './Logo.svelte';

  let index = $state(0);
  let busy = $state(false);
  /** Hinweis nach einem Versuch, der nicht geklappt hat (Erlaubnis verweigert, kein Verteiler, …) */
  let note = $state<string | null>(null);
  /** Der Schritt wurde versucht: Statt "Erlauben" steht dann "Weiter" */
  let attempted = $state(false);
  /** Mehrere Wege für Mitteilungen möglich: die Person wählt (UnifiedPush-App oder FCM) */
  let choices = $state<PushDistributor[] | null>(null);

  const steps = $derived(onboarding.steps ?? []);
  const step = $derived(steps[index]);
  const healthUpdate = $derived(healthStore.availability === 'update_required');

  onMount(() => void onboarding.plan());

  function next() {
    note = null;
    attempted = false;
    choices = null;
    if (index + 1 >= steps.length) onboarding.finish();
    else index += 1;
  }

  async function allowNotifications(choice?: string) {
    busy = true;
    note = null;
    choices = null;
    try {
      const outcome = await togglePushState(true, deviceLabel(), choice);
      if (outcome.active) return next();
      choices = outcome.choices;
      note = outcome.note;
      attempted = outcome.choices === null;
    } catch {
      note = t('common.failed');
      attempted = true;
    } finally {
      busy = false;
    }
  }

  async function connectHealth() {
    busy = true;
    note = null;
    try {
      const ok = await healthStore.enable();
      if (ok) return next();
      note = healthStore.availability === 'available' ? t('health.denied') : null;
      attempted = true;
    } catch {
      note = t('common.failed');
      attempted = true;
    } finally {
      busy = false;
    }
  }
</script>

<div class="auth">
  <div class="auth__box" role="dialog" aria-modal="true" aria-labelledby="setup-title">
    <Logo size={32} />
    {#if onboarding.steps === null}
      <p class="auth__lead" role="status">{t('common.loading')}</p>
    {:else if step}
      <p class="ds-overline">{t('setup.progress', { n: index + 1, total: steps.length })}</p>

      {#if step === 'notifications'}
        <span class="setup__icon"><Icon name="bell-ring" size={28} /></span>
        <h1 class="auth__title" id="setup-title">{t('setup.notifTitle')}</h1>
        <p class="auth__lead">{t('setup.notifLead')}</p>
        <p class="small muted">{t('setup.notifPrivacy')}</p>
        {#if note}<Banner tone="info">{note}</Banner>{/if}
        {#if choices}
          <div class="stack stack--tight">
            <p>{t('more.pushChoose')}</p>
            {#each choices as d (d.id)}
              <Button variant="secondary" disabled={busy} onclick={() => allowNotifications(d.id)}>{d.label}</Button>
              {#if d.hint}<p class="small muted">{d.hint}</p>{/if}
            {/each}
          </div>
        {/if}
        <div class="stack stack--tight">
          {#if attempted}
            <Button size="lg" onclick={next}>{t('setup.next')}</Button>
          {:else}
            <Button size="lg" icon="bell-ring" loading={busy} onclick={() => allowNotifications()}>{t('setup.notifAllow')}</Button>
            <Button variant="ghost" disabled={busy} onclick={next}>{t('setup.later')}</Button>
          {/if}
        </div>
      {:else}
        <span class="setup__icon"><Icon name="heart-pulse" size={28} /></span>
        <h1 class="auth__title" id="setup-title">{t('setup.healthTitle')}</h1>
        <p class="auth__lead">{t('setup.healthLead')}</p>
        <p class="small muted">{t('health.privacy')}</p>
        {#if healthUpdate}
          <Banner tone="info">{t('health.updateRequired')}</Banner>
          <Button variant="secondary" onclick={() => void HealthConnect.openStore().catch(() => {})}>{t('health.openStore')}</Button>
        {/if}
        {#if note}<Banner tone="info">{note}</Banner>{/if}
        <div class="stack stack--tight">
          {#if attempted || healthUpdate}
            <Button size="lg" onclick={next}>{t('setup.next')}</Button>
          {:else}
            <Button size="lg" icon="heart-pulse" loading={busy} onclick={connectHealth}>{t('setup.healthConnect')}</Button>
            <Button variant="ghost" disabled={busy} onclick={next}>{t('setup.later')}</Button>
          {/if}
        </div>
      {/if}
      <p class="small muted">{t('setup.laterHint')}</p>
    {/if}
  </div>
</div>

<style>
  .setup__icon {
    display: grid;
    place-items: center;
    width: 56px;
    height: 56px;
    border-radius: var(--radius-pill);
    background: var(--surface-2);
  }
</style>
