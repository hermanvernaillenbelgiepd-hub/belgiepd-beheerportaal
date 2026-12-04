FROM node:22-slim
# Private in-portal slides/document viewer: server-side Office → PDF, no public URLs.
RUN apt-get update && apt-get install -y --no-install-recommends \
    libreoffice-impress libreoffice-writer libreoffice-calc fonts-dejavu-core fonts-liberation \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY src ./src
COPY public ./public
COPY tests ./tests
COPY Dockerfile ./Dockerfile
# Archive-to-active CALL reuse must never duplicate or silently restore old numbers.
RUN node --test tests/personnel-call-reuse.test.js
# Identity transfers modify dossier ownership: release only after policy checks pass.
RUN node --test tests/dc-id-transfer.test.js tests/basic-observations.test.js tests/document-center.test.js tests/document-folders-links.test.js tests/activity-roster-order.test.js tests/officer-notifications.test.js tests/personal-notification-receipts.test.js tests/staff-activity-followup.test.js tests/auto-police-basic-access.test.js tests/multiservice-home-observations.test.js tests/basic-observation-target-selection.test.js tests/basic-observation-json-parser.test.js tests/basic-observation-archive.test.js tests/basic-observation-auto-archive.test.js tests/technical-center.test.js tests/technical-service-editors.test.js tests/azls-registered-docent-specialties.test.js tests/multiservice-profile-rank-visual.test.js tests/library-reuse-visual-artwork.test.js tests/service-profile-brandweer-parity.test.js tests/burger-uniform-grades.test.js tests/service-profile-grade-plate.test.js tests/azls-custom-specialty-visuals.test.js tests/citizen-role-reverification.test.js tests/personnel-specialty-level-privacy.test.js tests/ambulance-uniform-grade-options.test.js tests/weekrapporten-navigation-cleanup.test.js tests/police-call-proposals.test.js tests/personnel-create.test.js tests/police-series-assignment.test.js tests/police-fixed-status.test.js tests/depannage-awv-uniform-parity.test.js tests/burger-organogram-projection.test.js tests/depannage-organogram-overlap.test.js tests/roster-column-library.test.js tests/person-specialty-artwork.test.js tests/manual-burgerraad-recovery.test.js tests/manual-role-service-catalog.test.js tests/manual-role-technical-approval.test.js tests/checkride-policy.test.js tests/citizen-dossier-policy.test.js tests/user-access.test.js tests/discord-role-diagnostics.test.js tests/personnel-grouping-policy.test.js tests/personnel-group-settings.test.js tests/personnel-compact-ui.test.js \
 tests/personnel-first-paint-optimization.test.js \
 tests/dossier-observation-training-instructor.test.js \
 tests/historical-observation-import.test.js \
 tests/honorable-inp-reentry.test.js \
 tests/technical-access-simulator.test.js \
 tests/rollout-final-access-matrix.test.js \
 tests/rollout-honorable-and-commendations.test.js \
 tests/personnel-lifecycle.test.js \
 tests/personnel-decoration-policy.test.js \
 tests/training-requests-fortnight-reports.test.js && npm run check
RUN node --test tests/personnel-identity-return-review.test.js
RUN node --test tests/sanction-overview.test.js
RUN node --test tests/personnel-event-date-completeness.test.js
RUN node --test tests/dossier-weekrapport-endcontrole.test.js
RUN node --test tests/weekreport-immutable-archive.test.js
RUN node --test tests/dossier-registration-menu-restored.test.js
RUN node --test tests/leave-report-projection.test.js
RUN node --test tests/training-completion-overview.test.js
RUN node --test tests/meldingen-single-refresh-and-movement-groups.test.js
RUN node --test tests/sanction-measures-middenkader.test.js
RUN node --test tests/notification-scope-permissions.test.js
RUN node --test tests/training-planning-policy.test.js
RUN node --test tests/training-pathway-policy.test.js
RUN node --test tests/training-unified-workflow.test.js
RUN node --test tests/motor-instructor-roster.test.js
RUN node --test tests/training-specialty-approval.test.js
RUN node --test tests/portal-date-display.test.js
RUN node --test tests/training-instructor-choice.test.js
RUN node --test tests/training-general-instructor-policy.test.js
RUN node --test tests/dossier-administrative-corrections.test.js
RUN node --test tests/personnel-always-table.test.js
RUN node --test tests/personnel-rank-bot-recovery.test.js tests/personnel-rank-changes.test.js
RUN node --test tests/police-promotion-proposals.test.js
RUN node --test tests/global-personnel-archive.test.js
RUN node --test tests/siv-training-restrictions.test.js
RUN node --test tests/dossier-entry-order.test.js
RUN node --test tests/observation-rolling-trend.test.js
RUN node --test tests/personnel-status-checking-workflow.test.js
RUN node --test tests/dossier-entry-preview.test.js
RUN node --test tests/dossier-linked-cases.test.js
RUN node --test tests/dossier-notes-ping-readback.test.js
RUN node --test tests/dossier-case-readback-import.test.js
RUN node --test tests/activity-followup-status.test.js
RUN node --test tests/activity-return-policy.test.js
RUN node --test tests/activity-return-ui.test.js
RUN node --test tests/activity-monitor.test.js
RUN node --test tests/activity-center-model.test.js
RUN node --test tests/manual-leave-dates-and-notices.test.js
RUN node --test tests/fire-promotion-workflow.test.js
RUN node --test tests/dossier-last-five-expandable.test.js
RUN node --test tests/visual-design-settings.test.js
RUN node --test tests/visual-design-pages.test.js
RUN node --test tests/visual-design-developer-profile.test.js
RUN node --test tests/developer-readonly-profile.test.js
RUN node --test tests/developer-viewer-grants.test.js
RUN node --test tests/reference-dashboard-style.test.js
RUN node --test tests/portal-adaptive-layout.test.js
RUN node --test tests/ui-svg-icons.test.js
RUN node --test tests/organogram-police-three-series-workflow.test.js
RUN node --test tests/general-personnel-roster-actions.test.js
RUN node --test tests/activity-police-series-filter.test.js
RUN node --test tests/personnel-ping-scope-policy.test.js
RUN node --test tests/activity-roster-adaptive.test.js
RUN node --test tests/personnel-roster-responsive-consistency.test.js
RUN node --test tests/service-scoped-dossier-author.test.js
RUN node --test tests/roster-header-no-emoji-flash.test.js
RUN node --test tests/leave-shared-request-history.test.js
RUN node --test tests/personnel-primary-source.test.js
RUN node --test tests/portal-session-identity.test.js
RUN node --test tests/discord-role-event-hook.test.js
RUN node --test tests/dossier-grant-request-routes.test.js
RUN node --test tests/discord-role-audit.test.js
RUN node --test tests/portal-one-login-navigation.test.js
RUN node --test tests/service-role-hierarchy-instructor.test.js
RUN node --test tests/portal-service-scoped-navigation.test.js
RUN node --test tests/focus-roster.test.js
RUN node --test tests/technical-integration-status.test.js
RUN node --test tests/bpd-duty-schema-inspector.test.js
RUN node --test tests/bpd-duty-times-self.test.js
RUN node --test tests/bpd-duty-service-scope.test.js
RUN node --test tests/bpd-duty-monthly-preview.test.js
RUN node --test tests/dossier-foldable-views.test.js
RUN node --test tests/dossier-duty-leadership-view.test.js
RUN node --test tests/activity-center-triage-ui.test.js
RUN node --test tests/activity-records-compact-view.test.js
RUN node --test tests/activity-leave-exclusion.test.js
RUN node --test tests/activity-charts.test.js
RUN node --test tests/activity-dashboard-redesign.test.js
RUN node --test tests/activity-status-drilldown.test.js
RUN node --test tests/activity-ping-review-flow.test.js
RUN node --test tests/activity-recovery-snapshots.test.js
RUN node --test tests/bpd-player-activity-scope.test.js
RUN node --test tests/portal-login-performance-audit.test.js
RUN node --test tests/candidate-precheck.test.js
RUN node --test tests/service-applications-policy.test.js
RUN node --test tests/application-quiz.test.js
RUN node --test tests/application-tracks.test.js
RUN node --test tests/service-applications-routes.test.js
RUN node --test tests/application-stage-policy.test.js
RUN node --test tests/application-review-metadata.test.js
RUN node --test tests/request-provenance-flow.test.js
RUN node --test tests/leave-dual-recipient-notices.test.js
RUN node --test tests/personnel-name-dossier-shortcuts.test.js
RUN node --test tests/dossier-three-column-presentation.test.js
ENV PORT=8080
EXPOSE 8080
USER node
CMD ["node", "src/server.js"]
