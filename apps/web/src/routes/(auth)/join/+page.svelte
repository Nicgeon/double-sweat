<script lang="ts">
  import { t } from '#lib/i18n/index.svelte.ts';
  import { goto } from '$app/navigation';
  import { api, ApiError, unwrap } from '#lib/api/client.ts';
  import Banner from '#lib/components/Banner.svelte';
  import Button from '#lib/components/Button.svelte';
  import Field from '#lib/components/Field.svelte';
  import Segmented from '#lib/components/Segmented.svelte';
  import { session } from '#lib/state/session.svelte.ts';
  import { normalizeInviteCode } from '#lib/util/setup.ts';

  let code = $state('');
  let error = $state<string | null>(null);
  let busy = $state(false);
  let start = $state<'create' | 'join'>('join');
  const canCreate = $derived(session.health?.signup.mode === 'open' || session.health?.signup.mode === 'token');

  // Wer schon angemeldet ist, braucht diese Seite nicht (ohne Team fragt die App dort selbst nach dem Code)
  $effect(() => {
    if (session.user) void goto('/', { replaceState: true });
  });

  /** Prüft den Code gleich hier, damit ein Tippfehler an der Eingabe erklärt wird und nicht erst auf der nächsten Seite. */
  async function submit(e: SubmitEvent) {
    e.preventDefault();
    error = null;
    busy = true;
    try {
      const normalized = normalizeInviteCode(code);
      unwrap(await api.GET('/api/v1/invites/{code}', { params: { path: { code: normalized } } }));
      await goto(`/join/${encodeURIComponent(normalized)}`);
    } catch (err) {
      error = err instanceof ApiError ? err.message : t('common.failed');
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head><title>{t('start.joinDocTitle')} · Double Sweat</title></svelte:head>

<h1 class="auth__title">{t('start.joinTitle')}</h1>
{#if canCreate}
  <Segmented
    label={t('start.label')}
    options={[{ value: 'create', label: t('start.create') }, { value: 'join', label: t('start.join') }]}
    bind:value={start}
    onchange={(v) => v === 'create' && void goto('/register')}
  />
{/if}
<p class="auth__lead">{t('start.joinLead')}</p>
{#if error}<Banner tone="error">{error}</Banner>{/if}
<form class="form" onsubmit={submit}>
  <Field label={t('noTeam.code')} bind:value={code} placeholder="XXXX-XXXX-XXXX-XXXX" autocomplete="off" autocapitalize="characters" spellcheck={false} required />
  <div class="form__actions">
    <Button type="submit" size="lg" loading={busy}>{t('setup.next')}</Button>
    <Button variant="ghost" href="/login">{t('register.haveAccount')}</Button>
  </div>
</form>
