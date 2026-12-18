const loginSection = document.getElementById('loginSection');
    const dashboardSection = document.getElementById('dashboardSection');
    const loginForm = document.getElementById('loginForm');
    const loginError = document.getElementById('loginError');
    const logoutBtn = document.getElementById('logoutBtn');
    const loadMoreBtn = document.getElementById('loadMoreBtn');
    let currentNextCursor = null;
    
    // API configuration to handle different host ports if needed
    const apiBase = window.location.origin;

    // Check if already logged in
    const token = localStorage.getItem('admin_token');
    if (token) {
      showDashboard();
      fetchStats(token);
    }

    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const password = document.getElementById('adminPassword').value;
      const totpInput = document.getElementById('adminTotp');
      const totpCode = totpInput ? totpInput.value.trim() : '';
      loginError.classList.add('hidden');

      try {
        const res = await fetch(`${apiBase}/api/admin/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(totpCode ? { password, totpCode } : { password })
        });
        
        const data = await res.json();
        
        if (data.success) {
          localStorage.setItem('admin_token', data.token);
          showDashboard();
          fetchStats(data.token);
        } else {
          loginError.textContent = data.error || 'Login failed';
          loginError.classList.remove('hidden');
        }
      } catch (err) {
        loginError.textContent = 'Network error occurred.';
        loginError.classList.remove('hidden');
      }
    });

    logoutBtn.addEventListener('click', () => {
      const activeToken = localStorage.getItem('admin_token');
      if (activeToken) {
        fetch(`${apiBase}/api/admin/logout`, {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${activeToken}` }
        }).catch(() => {});
      }
      localStorage.removeItem('admin_token');
      dashboardSection.classList.add('hidden');
      logoutBtn.classList.add('hidden');
      loginSection.classList.remove('hidden');
      document.getElementById('adminPassword').value = '';
      const totpInput = document.getElementById('adminTotp');
      if (totpInput) totpInput.value = '';
    });

    function showDashboard() {
      loginSection.classList.add('hidden');
      dashboardSection.classList.remove('hidden');
      logoutBtn.classList.remove('hidden');
    }

    loadMoreBtn.addEventListener('click', () => {
      const activeToken = localStorage.getItem('admin_token');
      if (activeToken && currentNextCursor) {
        fetchStats(activeToken, currentNextCursor, true);
      }
    });

    async function fetchStats(token, startAfter = null, append = false) {
      try {
        const params = new URLSearchParams({ limit: '50' });
        if (startAfter) params.set('startAfter', startAfter);
        const res = await fetch(`${apiBase}/api/admin/stats?${params.toString()}`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        
        if (res.status === 401) {
          logoutBtn.click();
          return;
        }

        const data = await res.json();
        
        if (data.success) {
          document.getElementById('totalUsers').textContent = data.totalUsers;
          
          const tbody = document.querySelector('#usersTable tbody');
          if (!append) tbody.innerHTML = '';
          
          data.users.forEach(user => {
            const tr = document.createElement('tr');
            
            let dateStr = 'Unknown';
            if (user.createdAt && user.createdAt !== 'Unknown') {
              dateStr = new Date(user.createdAt).toLocaleDateString();
            }

            tr.innerHTML = `
              <td><strong>${escapeHtml(user.username)}</strong></td>
              <td>${escapeHtml(user.email)}</td>
              <td><span style="background: ${user.plan === 'pro' ? '#F59E0B' : '#E5E7EB'}; color: ${user.plan === 'pro' ? '#fff' : '#374151'}; padding: 2px 8px; border-radius: 12px; font-size: 0.75rem;">${escapeHtml(String(user.plan || 'free').toUpperCase())}</span></td>
              <td>${escapeHtml(String(user.habitCount ?? 0))}</td>
              <td>${escapeHtml(dateStr)}</td>
            `;
            tbody.appendChild(tr);
          });

          currentNextCursor = data.nextCursor || null;
          if (data.hasMore && currentNextCursor) {
            loadMoreBtn.classList.remove('hidden');
          } else {
            loadMoreBtn.classList.add('hidden');
          }
        }
      } catch (err) {
        console.error('Failed to fetch stats:', err);
      }
    }

    function escapeHtml(unsafe) {
      if (!unsafe) return '';
      return unsafe
           .replace(/&/g, "&amp;")
           .replace(/</g, "&lt;")
           .replace(/>/g, "&gt;")
           .replace(/"/g, "&quot;")
           .replace(/'/g, "&#039;");
    }
