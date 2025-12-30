import * as utils from './utils.js';
import * as api from './api.js';
import * as navigation from './navigation.js';
import * as modals from './modals.js';
import * as charts from './charts.js';
import * as profitability from './profitability.js';
import * as reconciliation from './reconciliation.js';







import { setupNavigation } from './navigation.js';
import { initializeModals } from './modals.js';
import { initializeChartsForSection } from './charts.js';

// Since this is a module, it's deferred by default.
// The DOM will be ready when this script runs.

// 1. Initialize Bootstrap modals
initializeModals();

// 2. Initialize reconciliation
reconciliation.initializeReconciliation();

// 3. Set up all navigation and UI event listeners
setupNavigation();

// 4. Load the data for the initial 'overview' section
initializeChartsForSection('overview');
