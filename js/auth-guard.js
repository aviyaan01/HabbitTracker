// Strict Authentication Guard: Protect all application pages from unauthenticated access
    (function () {
      try {
        var authUser = localStorage.getItem('currentUser') || localStorage.getItem('habbittracker_user');
        var authToken = localStorage.getItem('habbittracker_token');
        if (!authUser || !authToken) {
          window.location.replace('login.html');
        }
      } catch (e) {
        window.location.replace('login.html');
      }
    })();
