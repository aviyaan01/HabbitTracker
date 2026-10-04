# Username and Password as the App Sign-In Method

- **Status**: Accepted
- **Context**: Google account sign-in was removed from the backend, browser login, and Android shell. The application still needs Firebase Auth for phone verification and Firestore for profile and habit data, and it has a separate Google Drive app-data backup feature.
- **Decision**: Use the validated username, full name, class, and password signup form with bcrypt-backed sessions. Keep Firebase Auth/Firestore and retain browser Google Identity Services only for the isolated Drive app-data backup flow. Remove Android Credential Manager and Google ID token dependencies because no remaining native account-auth flow uses them.
- **Consequences**: New accounts require a password and email is optional. Google-only accounts that have no password cannot use the password login or restore routes; they need a separate migration path if they must retain access.
