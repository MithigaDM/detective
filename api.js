const API_BASE = 'https://detective.co.ke/daewood/api/query.php';
const API_TOKEN = 'ihTCOL123%!2';

async function fetchData(sql) {
    const url = `${API_BASE}?token=${API_TOKEN}&sql=${encodeURIComponent(sql)}`;
    try {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`API request failed: ${response.status}`);
        const data = await response.json();
        return data.success ? data.data : [];
    } catch (error) {
        console.error('Fetch Error:', error);
        return [];
    }
}

async function getSetting(category, key) {
    try {
        const sql = `SELECT setting_value FROM xzxueaos_detective_conan_liquor_shop.ospos_settings WHERE category = '${category.replace(/'/g, "''")}' AND setting_key = '${key.replace(/'/g, "''")}' LIMIT 1`;
        const result = await fetchData(sql);
        return result.length > 0 ? result[0].setting_value : null;
    } catch (error) {
        // If table doesn't exist, try to create it
        if (error.message.includes('500') || error.message.includes('table') || error.message.includes('doesn\'t exist')) {
            await createSettingsTable();
            return null; // Return null so it uses default
        }
        throw error;
    }
}

async function createSettingsTable() {
    const sql = `CREATE TABLE IF NOT EXISTS xzxueaos_detective_conan_liquor_shop.ospos_settings (
        category VARCHAR(50) NOT NULL,
        setting_key VARCHAR(255) NOT NULL,
        setting_value TEXT NOT NULL,
        PRIMARY KEY (category, setting_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;
    await fetchData(sql);
}

async function setSetting(category, key, value) {
    try {
        // First check if setting exists
        const checkSql = `SELECT COUNT(*) as count FROM xzxueaos_detective_conan_liquor_shop.ospos_settings WHERE category = '${category.replace(/'/g, "''")}' AND setting_key = '${key.replace(/'/g, "''")}'`;
        const checkResult = await fetchData(checkSql);
        const exists = checkResult[0]?.count > 0;

        let sql;
        if (exists) {
            // Update existing setting
            sql = `UPDATE xzxueaos_detective_conan_liquor_shop.ospos_settings SET setting_value = '${value.replace(/'/g, "''")}' WHERE category = '${category.replace(/'/g, "''")}' AND setting_key = '${key.replace(/'/g, "''")}'`;
        } else {
            // Insert new setting
            sql = `INSERT INTO xzxueaos_detective_conan_liquor_shop.ospos_settings (category, setting_key, setting_value) VALUES ('${category.replace(/'/g, "''")}', '${key.replace(/'/g, "''")}', '${value.replace(/'/g, "''")}')`;
        }

        const result = await fetchData(sql);
        return result !== null; // fetchData returns array for SELECT, but for INSERT/UPDATE it might return different
    } catch (error) {
        // If table doesn't exist, try to create it first
        if (error.message.includes('500') || error.message.includes('403') || error.message.includes('table') || error.message.includes('doesn\'t exist')) {
            await createSettingsTable();
            // Try again after creating table
            const sql = `INSERT INTO xzxueaos_detective_conan_liquor_shop.ospos_settings (category, setting_key, setting_value) VALUES ('${category.replace(/'/g, "''")}', '${key.replace(/'/g, "''")}', '${value.replace(/'/g, "''")}') ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`;
            const result = await fetchData(sql);
            return result !== null;
        }
        throw error;
    }
}

async function loadSettings() {
    try {
        const dayStartTime = await getSetting('dashboard', 'day_start_time') || '00:00';
        document.getElementById('day-start-time').value = dayStartTime;
    } catch (error) {
        console.error('Error loading settings:', error);
        // Fallback to default
        document.getElementById('day-start-time').value = '00:00';
    }
}

async function saveSettings() {
    const dayStartTime = document.getElementById('day-start-time').value;

    try {
        const success = await setSetting('dashboard', 'day_start_time', dayStartTime);
        if (success) {
            // Show success message
            const statusDiv = document.getElementById('settings-save-status');
            statusDiv.innerHTML = '<div class="alert alert-success alert-dismissible fade show" role="alert"><i class="bx bx-check me-1"></i>Settings saved successfully!<button type="button" class="btn-close" data-bs-dismiss="alert"></button></div>';

            // Auto-hide after 3 seconds
            setTimeout(() => {
                const alert = statusDiv.querySelector('.alert');
                if (alert) {
                    alert.classList.remove('show');
                    setTimeout(() => alert.remove(), 150);
                }
            }, 3000);
        } else {
            throw new Error('Failed to save setting');
        }
    } catch (error) {
        console.error('Error saving settings:', error);
        // Show error message with more details
        const statusDiv = document.getElementById('settings-save-status');
        let errorMessage = 'Failed to save settings. ';
        if (error.message.includes('403')) {
            errorMessage += 'The API may not have write permissions for the settings table. Please check server configuration.';
        } else if (error.message.includes('500')) {
            errorMessage += 'Database error occurred. The settings table may need to be created.';
        } else {
            errorMessage += 'Please try again or contact support.';
        }
        statusDiv.innerHTML = `<div class="alert alert-danger alert-dismissible fade show" role="alert"><i class="bx bx-error me-1"></i>${errorMessage}<button type="button" class="btn-close" data-bs-dismiss="alert"></button></div>`;

        // Auto-hide after 8 seconds for error messages
        setTimeout(() => {
            const alert = statusDiv.querySelector('.alert');
            if (alert) {
                alert.classList.remove('show');
                setTimeout(() => alert.remove(), 150);
            }
        }, 8000);
    }
}

// API function for sales payment data
async function fetchSalesPaymentData(startDate, endDate) {
    const url = `${API_BASE}?endpoint=reconciliation&startDate=${startDate}&endDate=${endDate}&token=${API_TOKEN}`;
    try {
        const response = await fetch(url);
        if (!response.ok) {
            throw new Error(`API request failed: ${response.status} ${response.statusText}`);
        }
        const data = await response.json();
        if (!data.success) {
            throw new Error(data.error || 'API returned error');
        }
        // Map API response to expected format
        return data.sales_payments.map(payment => ({
            id: payment.payment_id,
            payment_time: payment.payment_time,
            payment_amount: parseFloat(payment.payment_amount),
            payment_type: payment.payment_type,
            sale_id: payment.sale_id,
            matched: false, // Will be set by matching logic
            confidence_score: 0,
            matched_bank_id: null
        }));
    } catch (error) {
        console.error('Error fetching sales payment data:', error);
        throw error; // Re-throw to be handled by caller
    }
}

export {
   API_BASE,
   API_TOKEN,
   fetchData,
   getSetting,
   createSettingsTable,
   setSetting,
   loadSettings,
   saveSettings,
   fetchSalesPaymentData
};