<script lang="ts">
  import { i18n, t } from '#lib/i18n/index.svelte.ts';
  import type { MessageKey } from '#lib/i18n/messages.ts';
  import { onMount } from 'svelte';
  import Banner from '#lib/components/Banner.svelte';
  import Button from '#lib/components/Button.svelte';
  import Card from '#lib/components/Card.svelte';
  import Page from '#lib/components/Page.svelte';
  import Toggle from '#lib/components/Toggle.svelte';
  import { NATIVE } from '#lib/native/flag.ts';
  import { updateStore as u } from '#lib/state/update.svelte.ts';
  import { dateAndTime } from '#lib/util/format.ts';
  import { SOURCE_URL } from '#lib/util/source.ts';
  import { repoOf } from '#lib/util/update.ts';

  const repo = repoOf(SOURCE_URL);
  const supported = $derived(u.native === null || u.native.supported);
  const downloading = $derived(u.phase === 'downloading');
  const percent = $derived(u.total > 0 ? Math.min(100, Math.round((u.bytes / u.total) * 100)) : null);
  const busy = $derived(downloading || u.phase === 'installing');
  const size = (bytes: number) => `${new Intl.NumberFormat(i18n.current, { maximumFractionDigits: 1 }).format(bytes / 1_000_000)} MB`;

  // Beim Öffnen der Seite nachsehen, wenn es noch kein Ergebnis gibt (die Angaben zum Update und zur Datei fehlen sonst)
  onMount(() => {
    if (NATIVE && u.status === 'idle') void u.check();
  });

  /** Meldung zu einem Fehlercode; unbekannte Codes bekommen die allgemeine. */
  const ERRORS: Record<string, MessageKey> = {
    check: 'update.err.check',
    source: 'update.err.source',
    network: 'update.err.network',
    http: 'update.err.network',
    checksum: 'update.err.checksum',
    no_checksum: 'update.err.no_checksum',
    wrong_signer: 'update.err.wrong_signer',
    wrong_package: 'update.err.wrong_package',
    wrong_flavor: 'update.err.wrong_package',
    downgrade: 'update.err.downgrade',
    invalid_apk: 'update.err.invalid_apk',
    too_large: 'update.err.too_large',
    no_installer: 'update.err.no_installer',
    storage: 'update.err.storage',
  };
  const errorText = (code: string) => t(ERRORS[code] ?? 'update.err.other');
</script>

<Page title={t('update.title')} backHref="/profile">
  <div class="stack narrow">
    {#if !NATIVE}
      <Banner tone="info">{t('update.browserOnly')}</Banner>
    {:else}
      <Card>
        <div class="stack stack--tight">
          <p><strong>{t('update.installed', { version: u.current })}</strong></p>
          {#if u.status === 'checking'}
            <p class="small muted" role="status">{t('update.checking')}</p>
          {:else if u.status === 'current'}
            <p class="small muted">{t('update.upToDate')}{u.checkedAt ? ` ${t('update.checkedAt', { time: dateAndTime(u.checkedAt) })}` : ''}</p>
          {/if}
          {#if supported}
            <div class="row">
              <Button variant="secondary" size="sm" icon="refresh-cw" loading={u.status === 'checking'} disabled={busy} onclick={() => void u.check()}>{t('update.checkNow')}</Button>
            </div>
          {/if}
        </div>
      </Card>

      {#if !supported}
        <Banner tone="info">{t('update.unsupported')}</Banner>
      {:else}
        {#if u.status === 'failed'}
          <Banner tone="error">{errorText(u.error ?? 'check')}</Banner>
        {/if}

        {#if u.status === 'available' && u.info}
          {@const info = u.info}
          <section class="ds-card stack" aria-labelledby="update-available">
            <div class="stack stack--tight">
              <h2 class="ds-card__title" id="update-available">{t('update.available', { version: info.version })}</h2>
              {#if info.prerelease}<p class="small muted">{t('update.prerelease')}</p>{/if}
              {#if info.source === 'server'}<p class="small muted">{t('update.fromServer')}</p>{/if}
            </div>
            {#if info.notes.length > 0}
              <div class="stack stack--tight">
                <p class="ds-field__label">{t('update.changes')}</p>
                <ul class="notes small">
                  {#each info.notes as line (line)}<li>{line}</li>{/each}
                </ul>
              </div>
            {/if}

            {#if info.asset}
              {#if downloading}
                <div class="stack stack--tight" role="status">
                  <progress class="bar" max="100" value={percent ?? undefined} aria-label={t('update.downloading')}></progress>
                  <p class="small muted">{t('update.downloading')}{percent !== null ? ` ${percent} %` : ''} · {size(u.bytes)} / {size(u.total)}</p>
                </div>
                <Button variant="ghost" onclick={() => u.cancel()}>{t('update.cancel')}</Button>
              {:else if u.phase === 'installing'}
                <Banner tone="info">{t('update.installing')}</Banner>
                <Button variant="secondary" onclick={() => void u.install()}>{t('update.installAgain')}</Button>
              {:else if u.phase === 'permission'}
                <Banner tone="info" title={t('update.permissionTitle')}>{t('update.permissionBody')}</Banner>
                <div class="row">
                  <Button variant="secondary" onclick={() => void u.openInstallSettings()}>{t('update.openSettings')}</Button>
                  <Button onclick={() => void u.install()}>{t('update.installNow')}</Button>
                </div>
              {:else}
                {#if u.phase === 'failed' && u.error}<Banner tone="error">{errorText(u.error)}</Banner>{/if}
                <Button size="lg" icon="download" onclick={() => void u.download()}>{t('update.download')} ({size(info.asset.size)})</Button>
              {/if}
            {:else}
              <Banner tone="info" title={t('update.manualTitle')}>{t('update.manualBody')}</Banner>
            {/if}
            {#if info.pageUrl}<Button variant="ghost" size="sm" href={info.pageUrl}>{t('update.openRelease')}</Button>{/if}
          </section>
        {/if}

        <div class="ds-card ds-card--flush">
          <div class="ds-setting">
            <Toggle label={t('update.auto')} hint={t('update.autoHint')} checked={u.auto} onchange={(on) => u.setAuto(on)} />
          </div>
          <div class="ds-setting">
            <Toggle label={t('update.beta')} hint={t('update.betaHint')} checked={u.beta} onchange={(on) => { u.setBeta(on); void u.check(); }} />
          </div>
        </div>

        {#if u.source === 'server'}
          <p class="small muted">{t('update.privacyServer')}</p>
        {:else if repo}
          <p class="small muted">{t('update.privacy', { repo: `${repo.owner}/${repo.repo}` })} {t('update.privacyServerHint')}</p>
        {/if}
      {/if}
    {/if}
  </div>
</Page>

<style>
  .notes {
    margin: 0;
    padding-left: var(--space-5);
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .bar {
    width: 100%;
    height: 8px;
    accent-color: var(--accent, currentColor);
  }
</style>
