// If user is already authenticated, forward directly to main app
    try {
      var activeUser = localStorage.getItem('currentUser') || localStorage.getItem('habbittracker_user');
      var activeToken = localStorage.getItem('habbittracker_token');
      if (activeUser && activeToken) {
        window.location.replace('index.html?tab=daily');
      }
    } catch (_) {}
