# Project onboarding

## Q: What does this project's CI run on every PR?
Lint, unit tests, and a build. All three must pass before merge.

## Q: Where do feature branches get merged?
- main
- *develop
- release
- staging

## Q: Who reviews infrastructure changes?
The platform team. Tag them with @platform in your PR description.

## Q: What is the convention for commit messages?
Conventional Commits: `feat:`, `fix:`, `chore:`, etc. The changelog is generated from them.
