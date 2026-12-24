import React, { lazy, Suspense } from "react";
import SaveConfirmDialog from "./SaveConfirmDialog.jsx";
import SaveSafetyModal from "./SaveSafetyModal.jsx";
import LoadingProgressDialog from "./LoadingProgressDialog.jsx";

// Lazy-loaded heavy hub dialogs (mounted only when opened)
const CloningPrimerStudioDialog = lazy(() => import("./CloningPrimerStudioDialog.jsx"));
const SequenceAlignmentDialog = lazy(() => import("./SequenceAlignmentDialog.jsx"));
const FileConverterDialog = lazy(() => import("./FileConverterDialog.jsx"));
const SequenceSourceHubDialog = lazy(() => import("./SequenceSourceHubDialog.jsx"));
const SequencingLabDialog = lazy(() => import("./SequencingLabDialog.jsx"));
const AutoAnnotateDialog = lazy(() => import("./AutoAnnotateDialog.jsx"));
const ZeroCuttersDialog = lazy(() => import("./ZeroCuttersDialog.jsx"));
const ExternalToolsDialog = lazy(() => import("./ExternalToolsDialog.jsx"));

function getActiveLiveSequence(activeTab) {
  if (!activeTab) return null;
  const entry = typeof window !== "undefined" ? window._oveTabStores?.[activeTab.id] : null;
  return (
    entry?.store?.getState()?.VectorEditor?.[entry?.editorName]?.sequenceData ||
    activeTab.sequenceData
  );
}

export default function AppModals({
  activeModal,
  onCloseModal,
  tabs,
  activeId,
  activeTab,
  resolvedTheme,
  fastqInitialSource,
  onClearFastqSource,
  onRunAlignment,
  onOpenFile,
  onOpenSample,
  onAddPrimers,
  onOpenSequenceInTab,
  onApplyAutoAnnotations,
  onApplySangerToTab,
  onIndexQuietly,
  closePrompt,
  isSaving,
  onConfirmSave,
  onConfirmDontSave,
  onConfirmCancel,
  onConfirmSaveAll,
  onConfirmDontSaveAll,
  safetyModal,
  onCloseSafetyModal,
  loadingProgress,
  onCancelLoading,
}) {
  return (
    <>
      <Suspense fallback={null}>
        {activeModal?.type === "align" && (
          <SequenceAlignmentDialog
            isOpen={true}
            onClose={onCloseModal}
            tabs={tabs}
            onRunAlignment={onRunAlignment}
            onAddFile={onOpenFile}
            onAddSample={onOpenSample}
          />
        )}

        {activeModal?.type === "cloningStudio" && (
          <CloningPrimerStudioDialog
            isOpen={true}
            initialMode={activeModal?.mode || "primer"}
            onClose={onCloseModal}
            tabs={tabs}
            activeTabId={activeId}
            sequenceData={getActiveLiveSequence(activeTab)}
            initialSelection={activeModal?.selection || null}
            onAddPrimers={onAddPrimers}
            onOpenCloneInTab={(cloneSeqData) =>
              onOpenSequenceInTab(cloneSeqData.name, cloneSeqData)
            }
          />
        )}

        {activeModal?.type === "autoAnnotate" && (
          <AutoAnnotateDialog
            isOpen={true}
            onClose={onCloseModal}
            sequenceData={getActiveLiveSequence(activeTab)}
            onApplyFeatures={onApplyAutoAnnotations}
          />
        )}

        {activeModal?.type === "zeroCutters" && (
          <ZeroCuttersDialog
            isOpen={true}
            onClose={onCloseModal}
            sequenceData={getActiveLiveSequence(activeTab)}
          />
        )}

        {activeModal?.type === "converter" && (
          <FileConverterDialog
            isOpen={true}
            onClose={onCloseModal}
            tabs={tabs}
            activeTabId={activeId}
          />
        )}

        {activeModal?.type === "sourceHub" && (
          <SequenceSourceHubDialog
            isOpen={true}
            initialMode={activeModal?.mode || "library"}
            onClose={onCloseModal}
            tabs={tabs}
            onOpenSequenceInTab={onOpenSequenceInTab}
          />
        )}

        {activeModal?.type === "seqLab" && (
          <SequencingLabDialog
            isOpen={true}
            initialMode={activeModal?.mode || "sanger"}
            resolvedTheme={resolvedTheme}
            onClose={() => {
              onCloseModal();
              onClearFastqSource();
            }}
            tabs={tabs}
            activeTabId={activeId}
            fastqInitialSource={fastqInitialSource}
            onApplyToTab={onApplySangerToTab}
            onOpenNewTab={(name, seq) => {
              onOpenSequenceInTab(name, seq);
              onIndexQuietly(seq, null, "seq", "seqlab");
            }}
          />
        )}

        {activeModal?.type === "externalTools" && (
          <ExternalToolsDialog isOpen={true} onClose={onCloseModal} />
        )}
      </Suspense>

      {closePrompt && (
        <SaveConfirmDialog
          isOpen={true}
          fileName={closePrompt.tabsToProcess[closePrompt.currentIndex]?.name || "Untitled"}
          queueLength={closePrompt.tabsToProcess.length - closePrompt.currentIndex}
          onSave={onConfirmSave}
          onDontSave={onConfirmDontSave}
          onCancel={onConfirmCancel}
          onSaveAll={
            closePrompt.tabsToProcess.length - closePrompt.currentIndex > 1
              ? onConfirmSaveAll
              : null
          }
          onDontSaveAll={
            closePrompt.tabsToProcess.length - closePrompt.currentIndex > 1
              ? onConfirmDontSaveAll
              : null
          }
          isSaving={isSaving}
        />
      )}

      <SaveSafetyModal promptState={safetyModal} onClose={onCloseSafetyModal} />

      <LoadingProgressDialog
        isOpen={Boolean(loadingProgress)}
        title={loadingProgress?.title}
        subtitle={loadingProgress?.subtitle}
        stageIndex={loadingProgress?.stageIndex ?? 0}
        percent={loadingProgress?.percent ?? 10}
        detail={loadingProgress?.detail}
        canCancel={Boolean(loadingProgress?.canCancel)}
        onCancel={onCancelLoading}
      />
    </>
  );
}
