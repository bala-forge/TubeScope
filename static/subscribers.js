'use strict';
let subscriberReport = null;
actions.studioFile = () =>
  dialog(
    'Subscriber results',
    `<p>In YouTube Studio Analytics, open Advanced mode, group by content and export the table as CSV. Choose the report with English headers for Content, Views and Subscribers or Subscribers gained.</p>
  <p>TubeScope matches video IDs and calculates the rate per 1,000 views for that report period. Data stays in this tab until you clear it or reload.</p>
  <input type="file" id="subscriberFile" aria-label="Studio video CSV" accept=".csv,.tsv,.txt">
  ${subscriberReport ? `<small>${Object.keys(subscriberReport.videos).length} rows · ${subscriberReport.metric === 'net' ? 'Net subscribers' : 'Subscribers gained'}</small>${button('removeReport', 'Clear report', 'trash-2')}` : ''}
  ${link('https://studio.youtube.com/', 'YouTube Studio')}`,
  );
changes.subscriberFile = async (_, el) => {
  if (!el.files.length) return;
  const form = new FormData();
  form.append('file', el.files[0]);
  const data = await api('subscribers/import', form);
  if (!el.isConnected || !modal.open) return;
  subscriberReport = data;
  if (current === 'insights') { modal.close(); growthMode = 'csv'; drawGrowth(); return; }
};
actions.removeReport = () => {
  subscriberReport = null;
  modal.close();
  if (current === 'insights') { growthMode = growthReport ? 'analytics' : 'recent'; drawGrowth(); return; }
};
