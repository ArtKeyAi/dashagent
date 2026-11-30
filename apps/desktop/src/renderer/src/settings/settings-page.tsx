import type { AppSettings } from '@dashagent/types';
import { Power } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
  Notice,
  Skeleton,
  Switch,
} from '@dashagent/ui';
import { platform } from '@/lib/api';
import { call, errorMessage } from '@/lib/data';
import { DataScope } from '@/lib/data-scope';
import { ModelsSettings } from './models-section';

const quitKeys = platform === 'darwin' ? '⌘Q' : 'Ctrl+Q';
const signIn = platform === 'win32' ? 'sign in to Windows' : platform === 'darwin' ? 'log in to your Mac' : 'log in';

/**
 * The app's settings: which models do which work (M6b, from the orchestrator), then the app's own settings (M6), kept
 * by main rather than the orchestrator, so they answer while it's down: Start at login (off by default; only the user
 * turns it on), and how Dashagent keeps running in the tray. A desktop with no tray (plain GNOME) quits on close instead.
 */
export function SettingsPage() {
  return (
    <DataScope>
      <Settings />
    </DataScope>
  );
}

function Settings() {
  const loginId = useId();
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quitError, setQuitError] = useState<string | null>(null);

  const load = () => {
    setLoadError(null);
    call('app.settings', {}).then(setSettings, (cause: unknown) => setLoadError(errorMessage(cause)));
  };
  useEffect(load, []);

  const setStartAtLogin = async (startAtLogin: boolean) => {
    setSaving(true);
    setError(null);
    // The switch moves at once; a refusal puts it back.
    const before = settings;
    setSettings((current) => (current ? { ...current, startAtLogin } : current));
    try {
      setSettings(await call('app.setSettings', { startAtLogin }));
    } catch (cause) {
      setSettings(before);
      setError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  };

  // Until the settings answer, the usual case: a tray.
  const tray = settings?.tray ?? true;

  const quit = () => {
    setQuitError(null);
    call('app.quit', {}).catch((cause: unknown) => setQuitError(errorMessage(cause)));
  };

  return (
    <div className="px-6 pt-5 pb-16">
      <div className="flex max-w-[640px] flex-col gap-10">
        <ModelsSettings />
        <section aria-labelledby={`${loginId}-background`}>
          <h2 id={`${loginId}-background`} className="text-title-sm text-fg">
            In the background
          </h2>
          <p className="mt-0.5 text-body text-fg-secondary">
            {tray
              ? `Dashagent keeps running in the tray when you close the window. Quit from the tray menu or with ${quitKeys}.`
              : 'Your desktop shows no tray icons, so closing the window quits Dashagent and schedules wait until you open it again. To keep it running in the background, turn on a tray, such as GNOME’s AppIndicator extension.'}
          </p>

          <div className="mt-5 flex items-start justify-between gap-6 border-t border-border pt-4">
            <div className="min-w-0">
              <label htmlFor={loginId} className="text-body font-medium text-fg">
                Start at login
              </label>
              <p id={`${loginId}-hint`} className="mt-0.5 text-caption text-fg-secondary">
                {tray ? 'Opens Dashagent in the tray, without a window,' : 'Opens Dashagent'} when you {signIn}, so your schedules fire without opening it first.
              </p>
            </div>
            {settings ? (
              <Switch
                id={loginId}
                aria-describedby={`${loginId}-hint`}
                className="mt-1"
                checked={settings.startAtLogin}
                disabled={saving}
                onCheckedChange={(next) => void setStartAtLogin(next)}
              />
            ) : (
              <Skeleton className="mt-1 h-4 w-7" />
            )}
          </div>
          {loadError && (
            <Notice tone="failed" className="mt-3" action={<Button size="sm" onClick={load}>Try again</Button>}>
              Couldn’t read the settings: {loadError}
            </Notice>
          )}
          {error && (
            <Notice tone="failed" className="mt-3">
              Couldn’t change Start at login: {error}
            </Notice>
          )}

          <div className="mt-4 flex items-start justify-between gap-6 border-t border-border pt-4">
            <div className="min-w-0">
              <p className="text-body font-medium text-fg">Quit Dashagent</p>
              <p className="mt-0.5 text-caption text-fg-secondary">Stops the background service. Schedules don’t fire until you open Dashagent again.</p>
            </div>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button className="shrink-0">
                  <Power strokeWidth={1.75} aria-hidden />
                  Quit
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogTitle>Quit Dashagent?</AlertDialogTitle>
                <AlertDialogDescription>
                  Runs that are going stop, and schedules don’t fire until you open Dashagent again.{tray && ' Closing the window instead keeps it running in the tray.'}
                </AlertDialogDescription>
                <div className="mt-6 flex justify-end gap-2">
                  <AlertDialogCancel asChild>
                    <Button variant="ghost">Keep running</Button>
                  </AlertDialogCancel>
                  <AlertDialogAction asChild>
                    <Button onClick={quit}>Quit</Button>
                  </AlertDialogAction>
                </div>
              </AlertDialogContent>
            </AlertDialog>
          </div>
          {quitError && (
            <Notice tone="failed" className="mt-3">
              Couldn’t quit: {quitError}
            </Notice>
          )}
        </section>
      </div>
    </div>
  );
}
