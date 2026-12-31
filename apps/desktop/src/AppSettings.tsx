import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { AddonsPage } from "./addons/AddonsPage";
import { useAddons } from "./addons/useAddons";
import type { Api } from "./api";
import { ErrorBoundary } from "./components/error-boundary";
import { SettingsDialog, type SettingsSection } from "./components/settings-dialog";
import type { SettingField } from "./contracts/SettingField";
import type { SettingsPage as SettingsData } from "./contracts/SettingsPage";
import { message } from "./lib/utils";
import { AutomationsPage } from "./pages/AutomationsPage";
import { BackupPage } from "./pages/BackupPage";
import { MatrixPage } from "./pages/MatrixPage";
import { NotificationsPage } from "./pages/NotificationsPage";
import { PhonePage } from "./pages/PhonePage";
import { PreferencesPage, usePreferences } from "./pages/PreferencesPage";
import { ResourcesPage, RunningAgents } from "./pages/ResourcesPage";
import { SettingsPage } from "./pages/SettingsPage";
import { SkillsPage, type useSkills } from "./pages/SkillsPage";
import { StoragePage } from "./pages/StoragePage";
import type { useProviders } from "./useProviders";
import { useResources } from "./useResources";

interface Props {
  onShortcuts(): void;
  api: Api;
  section: SettingsSection | null;
  providers: ReturnType<typeof useProviders>;
  skills: ReturnType<typeof useSkills>;
  version: string | null;
  update: string | null;
  setUpdate(version: string): void;
  error: string | null;
  setError(error: string | null): void;
  onSection(section: SettingsSection): void;
  onClose(): void;
  /** An archived thread came back or went for good. */
  onThreads(): void;
  recentFolders: string[];
  onOpenThread(id: string): void;
}

/** Everything behind the settings dialog. Each section loads when it opens. */
export function AppSettings({ onShortcuts, api, section, providers, skills, version, update, setUpdate, error, setError, onSection, onClose, onThreads, recentFolders, onOpenThread }: Props) {
  // A slow example may finish after the user has left Skills, even if they later return.
  const visit = useRef(0);
  useLayoutEffect(() => () => { visit.current++; }, [section]);
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [fields, setFields] = useState<SettingField[]>([]);
  const [updateCheck, setUpdateCheck] = useState<"idle" | "checking" | "current">("idle");
  const [updateError, setUpdateError] = useState<string | null>(null);
  const { refresh: refreshAddons } = useAddons();
  const { resources, samples, sampleResources } = useResources(api, section === "activity", setError);
  const onSettings = section === "settings" || section === "permissions";
  // Without the allowed values the page still works, with every setting as text.
  const preferences = usePreferences(api.preferences, section === "settings");
  const loadSettings = useCallback(() => Promise.all([api.settingsPage(), api.settingFields().catch(() => [])]).then(
    ([loaded, allowed]) => { setFields(allowed); setSettings(loaded); },
    (failure: unknown) => setError(message(failure)),
  ), [api, setError]);
  useEffect(() => {
    if (onSettings) void loadSettings();
  }, [onSettings, loadSettings]);

  const running = <>
    <ResourcesPage samples={samples} resources={resources} error={error} />
    <RunningAgents
      resources={resources}
      onStop={(row) => {
        if (!row.thread) return;
        setError(null);
        api.stopProcess(row.thread, row.worker).then(
          () => void sampleResources(),
          (failure: unknown) => setError(message(failure)),
        );
      }}
    />
  </>;
  const backup = api.backup && <BackupPage backup={api.backup} onThreads={onThreads} />;
  return (
    <SettingsDialog section={section} onSection={onSection} onClose={onClose} phone={Boolean(api.phone)} notifications={Boolean(api.push)}>
      <ErrorBoundary key={section} name="This section" report={api.reportUiError}>
        {section === "providers" && (
          <MatrixPage
            loaded={providers.matrix} known={providers.loaded}
            probe={providers.probe}
            versions={providers.versions}
            onGeminiAccount={api.geminiAccount} usage={api} onOpenThread={onOpenThread} onRunning={() => onSection("activity")}
            onVersion={providers.syncVersions}
            onRunProbe={providers.runProbe}
            choices={providers.choices}
            onPicker={(key, value) => {
              setError(null);
              api.changeSetting(key, value, "Picked on the Providers page").then(
                providers.refreshChoices,
                (failure: unknown) => setError(message(failure)),
              );
            }}
          />
        )}
        {section === "automations" && api.automations && (
          <AutomationsPage api={api} load={api.automations} choices={providers.choices} recentFolders={recentFolders} onOpenThread={onOpenThread} />
        )}
        {section === "activity" && running}
        {section === "system" && (api.storage ? <StoragePage api={api} load={api.storage} onThreads={onThreads} onOpenThread={onOpenThread}>{backup}</StoragePage> : backup)}
        {section === "phone" && api.phone && <PhonePage phone={api.phone} />}
        {section === "notifications" && api.push && <NotificationsPage push={api.push} />}
        {section === "addons" && <AddonsPage />}
        {section === "skills" && <SkillsPage library={skills} onRun={async text => {
          const started = visit.current;
          const id = await api.startThread(skills.provider, skills.project, text, { trust: "ask", model: null, thoughtLevel: null });
          onThreads();
          if (started === visit.current) onOpenThread(id);
        }} />}
        {onSettings && (
          <SettingsPage onShortcuts={onShortcuts} permissions={section === "permissions"}
            largeSpeech={api.largeSpeech}
            preferences={<PreferencesPage loaded={preferences} save={api.savePreferences} />}
            page={section === "permissions" || preferences ? settings : null}
            fields={fields}
            version={version}
            update={update}
            updateNotes={api.updateNotes}
            updateCheck={updateCheck}
            updateError={updateError}
            onCheck={() => {
              setUpdateError(null);
              setUpdateCheck("checking");
              api.checkForUpdates().then((ready) => {
                if (ready) setUpdate(ready);
                setUpdateCheck(ready ? "idle" : "current");
              }, (failure: unknown) => {
                setUpdateCheck("idle");
                setUpdateError(message(failure));
              });
            }}
            onRestart={() => void api.restartToUpdate().catch((failure: unknown) => setUpdateError(message(failure)))}
            error={error}
            onChange={(key, value, reason) => {
              setError(null);
              // The row that made the change shows why it was refused.
              return api.changeSetting(key, value, reason).then(loadSettings);
            }}
            onUndo={(change) => {
              setError(null);
              api.undoSettingChange(change).then(
                () => { refreshAddons?.(); return loadSettings(); },
                (failure: unknown) => setError(message(failure)),
              );
            }}
          />
        )}
      </ErrorBoundary>
    </SettingsDialog>
  );
}
