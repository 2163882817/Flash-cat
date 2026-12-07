import {NotificationProvider} from './features/notifications/NotificationContext';
import {CommentReportDraftScope} from './features/reports/CommentReportDraftScope';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { AccountProvider } from './features/auth/AccountContext';
import { createAccountCampStore } from './adapters/account-camp';
import { prepareBrowserImage } from './platform/browser-images';
import { registerServiceWorker } from './features/pwa/register-sw';
import './styles.css';

// Local community records use a verified account scope; guest records stay separate.
const accountStore = createAccountCampStore(() => window.localStorage);
const demoPersistence = accountStore.guest;

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter><AccountProvider store={accountStore}><CommentDraftScope><CommentReportDraftScope><NotificationProvider><App persistence={demoPersistence} prepareImage={prepareBrowserImage} /></NotificationProvider></CommentReportDraftScope></CommentDraftScope></AccountProvider></BrowserRouter>
  </React.StrictMode>,
);
registerServiceWorker();
import {CommentDraftScope} from './features/comments/CommentDraftScope';
