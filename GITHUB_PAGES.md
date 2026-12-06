# Publish StudyNest with GitHub Pages (Android-friendly)

1. Extract `StudyNest-GitHub.zip` on your device.
2. On GitHub, create a new repository named `studynest` (or another name you prefer).
3. Open the repository and choose **Add file → Upload files**.
4. Upload the contents inside the extracted `studynest` folder. Make sure `index.html` is at the repository root, not inside an extra nested folder.
5. Commit the upload to the `main` branch.
6. Open **Settings → Pages**.
7. Under **Build and deployment**, choose **Deploy from a branch**.
8. Select branch `main` and folder `/ (root)`, then Save.
9. Wait for GitHub Pages to publish the site. Its address will look like `https://YOUR-USERNAME.github.io/studynest/`.
10. Complete the Firebase steps in `FIREBASE_SETUP.md` before using shared rooms.

You can update files later by uploading replacements to the same repository paths and committing them.

## Important

GitHub Pages is public hosting. Do not upload private credentials. The Firebase web config belongs in the frontend; Firebase database rules enforce access. Never upload service-account JSON files, admin keys or permanent TURN credentials.
