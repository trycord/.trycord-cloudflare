// Builds the Cloudflare deployment tree for Trycord.
//
// This repo holds only the deployment: the Wrangler config, the Worker, the
// build, and the built tree. The product source (public/ and frontend/)
// lives in the main repo and is fetched here at a pinned ref, so there is one
// copy of the source and this repo can never drift into carrying a stale fork
// of it.
//
// The build lives in this file rather than in build-pages.sh on purpose: the
// script and the verifier previously had parallel bash and Node
// implementations, the two drifted, and the verifier went on passing while
// asserting a tree the build no longer produced. One implementation, run by
// both, is cheaper than two that agree today.
//
// Usage:
//   node build.js                       # build the pinned product commit
//   TRYCORD_REF=<sha> node build.js     # pin an exact commit
//   TRYCORD_REPO=<path-or-url> node build.js
const { execFileSync } = require('child_process');
const { createHash } = require('node:crypto');
const fs = require('fs');
const path = require('path');
const { assertEntry, copyPublishedTree, checkPublishedTree } = require('./publish-tree');
const { protectRollout } = require('./rollout-chunks');

// The product source. This deployment holds only the deployment, so the
// product source is fetched from the product repository at a pinned ref.
//
// The default was once changed to point at this repository, which would have
// made the build build the deployment from itself: the tree it produced would
// be the tree of a previous build, published as if it were new. The build now
// refuses to fetch itself, and the default is the product repository again.
const repository = process.env.TRYCORD_REPO || 'https://github.com/trycord/.trycord.git';
const REPO = /^(https?:|git@|ssh:|file:)/.test(repository) ? repository : path.resolve(repository);

// Update the pin deliberately when promoting a new product build.
const COMPATIBLE_REF = '0ef44c51e405251eb18bc78f3949b05d5289df78';
const REF = process.env.TRYCORD_REF || COMPATIBLE_REF;
const AUTH_STYLE_REF = '0b65af42fe7b75e8e913649aba76f850e7204b03';
const AUTH_MOTION_REF = '261edb67ec39245fb8ccc790dab0c52ec790cd60';
const STARTUP_REF = '23737a3e49a6f3288aec506407f23d0d843132fa';
const LOGO_REF = 'a6c260931fc988f3e0a0c1afbbbf470cf2d2137a';
const OCCUPANTS_REF = '7cced5e6523c09afd20b86689a87caa0b56a40fe';
const WORKSPACE_LOAD_REF = '904020340a393cd7a612e80162586f3d1597431a';
const EXPANSION_REF = '34275cbfa21bf285d41b54c6c8329d6e147abecf';
const SETTINGS_REF = '021279b601d1f6497906cce4005ecd8ae2248ec6';
const SHOWCASE_REF = '959db7c8fc3b45af87deeb5a5faa67a2febee6d5';
const HOME_MEDIA_REF = '835347c7f8af5bc0fae32b7a3b8494101b10b32c';
const HOME_COPY_REF = '8929403e3f5236e0f9072a8e01a363e906b7eba0';
const FEDERATED_RAIL_REF = '56f931a09b4a6c1a218ee7447abcff567ec44796';
const HOSTED_PICKER_REF = 'd40b0154341af0084b8889d0ad961ae9e011eb17';
const HOME_HEADLINE_REF = '608712d9b879ad89b6f170da4d00c95fb060a5ae';
const AUTH_EXPERIENCE_REF = 'a1c0da591919e08e110041f15b4312d6c887577a';
const APP_POLISH_REF = '465f34844a7b711a89955053bc426a030072f93f';
const ADMIN_FEDERATION_REF = '268e5aa69d9fbcd59b879d7c3d08e82b82a1e439';
const BOT_INSTALL_REF = '80b599eee95344042d8926124721652ec50ffcf7';
const MOBILE_INBOX_REF = '6bccca29dce5821efe8e90a2882dc8b6722c7f1d';
const SETTINGS_UX_REF = '377d860826d6b1e0ec247c16f2574b0e5bee0e9c';
const DM_BUBBLES_REF = '8a8a16824df554afe95cc189ecd96964cd068773';
const EARNED_BADGES_REF = '16e81f54b84d430c28ce895291c7f5c431e55fc6';
const EMBER_RESTORE_REF = 'e843c3b3304ebedf2aadcddd396b9df92d1a92ca';
const PARITY_RESTORE_REF = 'ee8208d38302c6ee303ff7a144265c71d1329339';
const GLASS_RANGE_REF = '74a52a35f82c5a18b609e5520c7e524baadf4999';
const ENCRYPTION_CONTINUATION_REF = 'c7db78821e55a8de78fe94bc0084b02fd361f8f6';
const CANONICAL_ADMIN_REF = 'ce56cb0aad101db105d8c1441143a1085ae088eb';
const FULL_BLEED_DM_REF = '5ac4b80d8e70dc7d08595514f483fd2d60b46863';
const ADMIN_REMAKE_REF = 'b394bef8027ad365e6e23ff81905fb665b19ac2f';
const LOADING_AND_ADMIN_ENTRY_REF = '8025cdcd5d8b88ec00411554cc9f1998b21e27c1';
const VOICE_ENTRY_REF = 'eac2a4b3228a8b73f55f33e0bf5bb46c538b0017';
const MOBILE_POLISH_REF = '8ba039b265fd0c552ebfbec6b4157d1bf56bc006';
const ADMIN_ACCESS_REF = '01d04278bb697e432f04a119d02152fe4141d30a';
const ADMIN_VISUAL_REF = 'a63820bcc07451f4bb851ed6bc36c2e165527936';
const SKETCH_REF = 'fd18af9bac1ad0d6bb7ed19fda9e86bf5989585a';
const TEMPLATES_REF = 'c0743a4fdaf62b7cf0402eb0ae79d2987dd9e158';
const PROFILE_AMBIENCE_REF = 'b028a99544bf48576291d41787aeadefdfb60d3c';
const APPEARANCE_PRESETS_REF = 'f0fffc5210818397e50d77d409298f9129835e8f';
const VISUAL_CONTROLS_REF = '8933023f2373434b31992f516f940992d8c96d8c';
const TYPED_HEADLINE_REF = 'd03378eeb0719ebed8961f63128bb72939d77b26';
const EDITORIAL_SITE_REF = 'dfe7680d20303411177bd2ad8c4152f757119fe3';
const RECOVERY_REF = 'a90cac2041169334669beb1f504e986157022d46';
const GLASS_REFINEMENT_REF = '2cb8eb9fcbc71d520cf49d5898da0abaca9affce';
const CONNECTION_REVIEW_REF = 'd7d226067f6824afa26d078092ae66bf2f66aaf3';
const DEMO_POLISH_REF = '3d0a02a6ce7b24fb3c8aa00bb42a522cde9ced3b';
const STANDALONE_PORTAL_REF = '95eb505b1e607a90c80e80f3525f86a19a936955';
const RC3_REF = '6abbd448d9e8ce32bbf0980ac1a58c346c31965b';
const RC4_REF = 'a33aa1a9173c818162839d70d0b834dc05a2dfb3';
const RC5_REF = '75a6c341a26f97dcda76860945a0f67dd0bf9a0f';
const RC6_REF = '4790bb7f9c41bca179309cf50cbd30e8c9c5964d';
const RC7_REF = '0cab2e54a5387ad13708045b0818e04a49eeb2eb';
const RC8_REF = '65cd4451e2ab35ea3a98ebf92f9dffe49a547f42';
// Pin the integrated product commit here when promoting RC9. Overrides are for local verification.
const RC9_REF = process.env.TRYCORD_RC9_REF || '672b20756de0291f8a12bc91088bcdbdc750dd0a';
if (RC9_REF && !/^[a-f0-9]{40}$/.test(RC9_REF)) throw new Error('TRYCORD_RC9_REF must be an exact product commit.');
const RC10_REF = process.env.TRYCORD_RC10_REF || '000bcff57cfb23bcd21571533f1dd5cd63ed071a';
if (!/^[a-f0-9]{40}$/.test(RC10_REF)) throw new Error('TRYCORD_RC10_REF must be an exact product commit.');
const RC11_REF = process.env.TRYCORD_RC11_REF || '3e0ff1f34ebac0e9eeca649b81c26f4338357a63';
if (!/^[a-f0-9]{40}$/.test(RC11_REF)) throw new Error('TRYCORD_RC11_REF must be an exact product commit.');
const RC12_REF = process.env.TRYCORD_RC12_REF || '87cb98449365217f2500766f4799a2cdc07acfc6';
if (!/^[a-f0-9]{40}$/.test(RC12_REF)) throw new Error('TRYCORD_RC12_REF must be an exact product commit.');
const RC13_REF = process.env.TRYCORD_RC13_REF || 'ccfd26b0efd1c9de36006cd72ed3fc9a9d327df5';
if (!/^[a-f0-9]{40}$/.test(RC13_REF)) throw new Error('TRYCORD_RC13_REF must be an exact product commit.');
const EXPANSION_PATHS = [
  "frontend/packages/voiceSession.js",
  "frontend/src/app/App.tsx",
  "frontend/src/app/Shell.tsx",
  "frontend/src/app/channel-activity.css",
  "frontend/src/features/community/MemberManagement.tsx",
  "frontend/src/features/members/ContextMemberManagement.tsx",
  "frontend/src/features/messages/Composer.tsx",
  "frontend/src/features/messages/MessageText.tsx",
  "frontend/src/features/messages/ThreadDialog.tsx",
  "frontend/src/features/messages/mention-completion.css",
  "frontend/src/features/messages/mentionCompletion.ts",
  "frontend/src/features/support/SupportDesk.tsx",
  "frontend/src/features/support/support-desk.css",
  "frontend/src/features/voice/ChannelOccupants.tsx",
  "frontend/src/features/voice/channel-occupants.css",
  "frontend/src/platform/api.ts",
  "frontend/src/platform/channelActivity.ts",
  "frontend/src/platform/legacy.ts",
  "frontend/src/platform/platformAdminApi.ts",
  "frontend/src/platform/router.ts",
  "frontend/src/platform/supportLinks.ts",
  "frontend/src/screens/AdminAccountEnforcement.tsx",
  "frontend/src/screens/AdminMailSettings.tsx",
  "frontend/src/screens/ChannelConversation.tsx",
  "frontend/src/screens/PageDirectory.tsx",
  "frontend/src/screens/PlatformAdmin.tsx",
  "frontend/src/screens/VoiceMedia.tsx",
  "public/support.html"
];
// These screens had diverged before the pinned base; take them and their direct feature assets as a unit.
const EXPANSION_SNAPSHOTS = [
  'frontend/src/platform/pagesApi.ts',
  'frontend/src/screens/AuthPasswordField.tsx',
  'frontend/src/screens/auth-password-field.css',
  "frontend/src/features/members/MemberSidebar.tsx",
  "frontend/src/screens/SignIn.tsx",
  "frontend/src/screens/VoiceRoom.tsx",
  "frontend/src/screens/voice-media.css",
  "frontend/src/features/members/CommunityMemberProfile.tsx",
  "frontend/src/features/members/community-member-profile.css",
  "frontend/src/features/members/member-roster.css",
  "frontend/src/features/profiles/ProfileBadges.tsx",
  "frontend/src/features/profiles/profile-badges.css",
  "frontend/src/features/music/Music.tsx",
  "frontend/src/features/music/music.css",
  "frontend/src/platform/communityProfiles.ts"
];
const WORKSPACE_LOAD_PATHS = ['frontend/src/main.tsx', 'frontend/src/app/App.tsx', 'frontend/src/app/AppLoadBoundary.tsx'];
const OCCUPANTS_PATHS = ['frontend/src/app/Shell.tsx', 'frontend/src/platform/api.ts', 'frontend/src/features/voice/ChannelOccupants.tsx', 'frontend/src/features/voice/channel-occupants.css'];
const LOGO_PATHS = ['frontend/client.html', 'frontend/src/app/Shell.tsx', 'frontend/src/screens/AuthFrame.tsx'];
const STARTUP_PATHS = ['frontend/src/platform/config.ts'];
const AUTH_MOTION_PATHS = ['frontend/src/screens/AuthFrame.tsx', 'frontend/src/screens/auth-frame.css'];
const AUTH_STYLE_PATHS = ['frontend/src/screens/AuthFrame.tsx', 'frontend/src/screens/auth-frame.css', 'public/css/site.css'];
const ADMIN_CLIENT_REF = '293a8a8a81b12294a79c3074419ce29c927296d8';
const ADMIN_CLIENT_PATHS = [
  'frontend/client.html',
  'frontend/src/app/Shell.tsx',
  'frontend/src/features/account-surfaces/Announcements.tsx',
  'frontend/src/platform/platformAdminApi.ts',
  ...['AdminConfiguration.tsx', 'AdminCredentials.tsx', 'AdminMailSettings.tsx', 'AdminPublicPages.tsx', 'AdminVoiceSettings.tsx',
    'IncidentConsole.tsx', 'PlatformAdmin.tsx', 'admin-configuration.css', 'admin-mail-settings.css',
    'admin-credentials.css', 'admin-publishing.css', 'admin-voice-settings.css', 'platform-admin.css'].map(name => 'frontend/src/screens/' + name),
];

// The repository this deployment itself lives in.
//
// A build that fetched the deployment's own repository would build the
// deployment from itself: the tree it produced would be the tree of a
// previous build, and it would be published as if it were new. That is not a
// mistake anybody makes on purpose, and it is exactly the failure the
// deployment reported - a build whose default repository was this
// repository.
//
// So the build refuses to fetch itself, and says what it was told to fetch
// and what it refused, rather than quietly building the wrong thing.
const DEPLOYMENT_REPO = 'https://github.com/trycord/.trycord-cloudflare.git';
const ROOT = __dirname;
const SRC = path.join(ROOT, '.build', 'src');
const DIST = path.join(ROOT, 'dist');

// Where this deployment mounts the app. A const declared next to the function
// that reads it is in its temporal dead zone when the build runs, so it lives
// with the other paths.
const APP_MOUNT = (process.env.TRYCORD_APP_MOUNT || '/app').replace(/\/+$/, '');

const git = (...args) => execFileSync('git', args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();

// A commit ID is not a branch name; pinned and movable refs resolve separately.
const looksLikeSha = /^[0-9a-f]{7,40}$/i.test(REF);

// Whether the build has been told to fetch the deployment's own repository.
function fetchingItself() {
  const here = String(REPO).replace(/\.git$/, '').replace(/\/+$/, '');
  const self = DEPLOYMENT_REPO.replace(/\.git$/, '').replace(/\/+$/, '');
  return here === self || here.endsWith('/.trycord-cloudflare') || here.endsWith('/trycord-cloudflare');
}

function fetchSource() {
  if (fetchingItself()) {
    throw new Error(
      'FATAL: the build was told to fetch ' + REPO + ', which is the deployment '
      + 'repository itself. The product source lives in '
      + DEPLOYMENT_REPO.replace('.trycord-cloudflare', '.trycord')
      + '; set TRYCORD_REPO to it, or leave TRYCORD_REPO unset.',
    );
  }
  const isLocal = !/^(https?:|git@|ssh:|file:)/.test(REPO);
  const existing = fs.existsSync(path.join(SRC, '.git'));
  const checkoutMatches = existing &&
    git('-C', SRC, 'remote', 'get-url', 'origin') === REPO &&
    git('-C', SRC, 'rev-parse', '--is-shallow-repository') === 'false';
  if (!checkoutMatches) {
    // Replace old shallow caches rather than repeatedly rewriting .git/shallow.
    // Keep the commit graph; Git can fetch blobs lazily as each file is read.
    fs.rmSync(SRC, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(SRC), { recursive: true });
    process.stdout.write(`cloning ${REPO} @ ${REF}\n`);
    git('clone', '--quiet', '--no-checkout', ...(isLocal ? [] : ['--filter=blob:none']), REPO, SRC);
  } else {
    process.stdout.write(`updating source to ${REF}\n`);
  }

  // Pins are immutable. Reuse an available commit, but always fetch a movable ref.
  const target = looksLikeSha ? ensurePinnedCommit(REF) : (() => {
    git('-C', SRC, 'fetch', '--quiet', 'origin', REF);
    return git('-C', SRC, 'rev-parse', '--verify', 'FETCH_HEAD^{commit}');
  })();
  git('-C', SRC, 'checkout', '--quiet', '--force', target);
  const head = git('-C', SRC, 'rev-parse', 'HEAD');
  process.stdout.write(`source at ${head}\n`);
  return head;
}

// Whether the clone already holds a commit.
function commitIsPresent(sha) {
  try {
    git('-C', SRC, 'cat-file', '-e', sha + '^{commit}');
    return true;
  } catch {
    return false;
  }
}

function ensurePinnedCommit(sha) {
  if (!commitIsPresent(sha)) git('-C', SRC, 'fetch', '--quiet', 'origin', sha);
  return git('-C', SRC, 'rev-parse', '--verify', sha + '^{commit}');
}

// Build exactly the same frontend package Docker and the local instance use.
function clientDir() {
  return path.join(SRC, 'frontend', 'dist');
}

function stagePatch(label, from, to, paths) {
  ensurePinnedCommit(to);
  const patch = execFileSync('git', ['-C', SRC, 'diff', '--binary', from, to, '--', ...paths]);
  if (!patch.length) throw new Error('The pinned ' + label + ' update has no deployment changes.');
  // This is the build-owned checkout. Clean only overlay paths that an older
  // build may have left untracked; stage new paths so forced checkout resets
  // both the index and worktree before the next build.
  git('-C', SRC, 'clean', '-f', '--', ...paths);
  execFileSync('git', ['-C', SRC, 'apply', '--check', '--index'], { input: patch });
  execFileSync('git', ['-C', SRC, 'apply', '--index'], { input: patch });
  process.stdout.write(`${label} from ${to}\n`);
}

function stageSnapshot(label, from, to, paths) {
  ensurePinnedCommit(to);
  const options = ['-C', SRC, 'diff', '--name-only', '--no-renames', '-z'];
  const list = (filter) => execFileSync('git', [...options, '--diff-filter=' + filter, from, to, '--', ...paths])
    .toString().split('\0').filter(Boolean);
  if (list('D').length) throw new Error('Review removed files before promoting ' + label + '.');
  const files = list('AMT');
  if (!files.length) throw new Error('The pinned ' + label + ' has no deployment changes.');
  git('-C', SRC, 'checkout', to, '--', ...files);
  process.stdout.write(label + ' from ' + to + '\n');
}

function buildClient() {
  if (REF === COMPATIBLE_REF) {
    stagePatch('auth styling', AUTH_STYLE_REF + '^', AUTH_STYLE_REF, AUTH_STYLE_PATHS);
    stagePatch('auth orbit motion', AUTH_MOTION_REF + '^', AUTH_MOTION_REF, AUTH_MOTION_PATHS);
    stagePatch('client startup', STARTUP_REF + '^', STARTUP_REF, STARTUP_PATHS);
    stagePatch('administration client', COMPATIBLE_REF, ADMIN_CLIENT_REF, ADMIN_CLIENT_PATHS);
    stagePatch('embedded client mark', LOGO_REF + '^', LOGO_REF, LOGO_PATHS);
    stagePatch('voice channel occupants', OCCUPANTS_REF + '^', OCCUPANTS_REF, OCCUPANTS_PATHS);
    stagePatch('workspace lazy loading', WORKSPACE_LOAD_REF + '^', WORKSPACE_LOAD_REF, WORKSPACE_LOAD_PATHS);
    stagePatch('community and support workflows', WORKSPACE_LOAD_REF, EXPANSION_REF, EXPANSION_PATHS);
    git('-C', SRC, 'checkout', EXPANSION_REF, '--', ...EXPANSION_SNAPSHOTS);
    stageSnapshot('personal and community settings', EXPANSION_REF, SETTINGS_REF, ['frontend/mobile', 'frontend/src']);
    git('-C', SRC, 'checkout', SETTINGS_REF, '--', 'frontend/src/platform/api.ts');
    stageSnapshot('public showcase', SETTINGS_REF, SHOWCASE_REF, ['public']);
    stageSnapshot('compact homepage media', SHOWCASE_REF, HOME_MEDIA_REF, ['public/media']);
    stageSnapshot('homepage stories and motion', HOME_MEDIA_REF, HOME_COPY_REF, ['public/home.html', 'public/css']);
    stageSnapshot('joined Continuum servers', HOME_COPY_REF, FEDERATED_RAIL_REF, ['frontend/src', 'frontend/tests/parity']);
    stageSnapshot('hosted endpoint picker', FEDERATED_RAIL_REF, HOSTED_PICKER_REF, ['frontend/src', 'frontend/tests/parity']);
    stageSnapshot('homepage server and community headlines', HOME_COPY_REF, HOME_HEADLINE_REF, ['public/home.html', 'public/js']);
    stageSnapshot('authentication, recovery email, and conversation polish', HOSTED_PICKER_REF, AUTH_EXPERIENCE_REF, ['frontend/src', 'frontend/mobile', 'frontend/packages', 'frontend/tests/parity']);
    stageSnapshot('app page polish', AUTH_EXPERIENCE_REF, APP_POLISH_REF, ['frontend/src', 'frontend/mobile', 'frontend/packages', 'frontend/tests/parity']);
    git('-C', SRC, 'checkout', APP_POLISH_REF, '--', 'frontend/src/features/community/CommunityTemplateMarket.tsx', 'frontend/src/platform/communityTemplatesApi.ts');
    stageSnapshot('administration federation', APP_POLISH_REF, ADMIN_FEDERATION_REF, ['frontend/src', 'frontend/tests/parity']);
    stageSnapshot('developer bot installation', ADMIN_FEDERATION_REF, BOT_INSTALL_REF, ['frontend/src', 'frontend/js/features/developer.js', 'frontend/tests/parity', 'public/developers.html', 'public/developers/index.html']);
    stageSnapshot('mobile DM inbox', BOT_INSTALL_REF, MOBILE_INBOX_REF, ['frontend/src', 'frontend/mobile', 'frontend/tests/parity']);
    stageSnapshot('navigation, settings modes, mobile compatibility and public refresh', MOBILE_INBOX_REF, SETTINGS_UX_REF, ['frontend/src', 'frontend/mobile', 'frontend/app.webmanifest', 'frontend/scripts/stage-web.mjs', 'frontend/tests/parity', 'frontend/tests/mobile-settings-presentation.test.js', 'frontend/tests/mobile-surface-presets.test.js', 'public']);
    stageSnapshot('mobile DM bubbles', SETTINGS_UX_REF, DM_BUBBLES_REF, ['frontend/src', 'frontend/mobile', 'frontend/tests/parity']);
    git('-C', SRC, 'checkout', DM_BUBBLES_REF, '--', 'frontend/src/features/messages/timeline-actions.css');
    stageSnapshot('earned profile badges', DM_BUBBLES_REF, EARNED_BADGES_REF, ['frontend/src', 'frontend/tests/parity']);
    stageSnapshot('Appearance settings switch and original dark Ember glass', EARNED_BADGES_REF, EMBER_RESTORE_REF, ['frontend/src', 'frontend/mobile', 'frontend/tests/parity', 'frontend/tests/mobile-settings-presentation.test.js']);
    stageSnapshot('two-step setup, moderator notes and portable downloads', EMBER_RESTORE_REF, PARITY_RESTORE_REF, ['frontend/src', 'frontend/tests/parity']);
    stageSnapshot('darker Ember and visible adjustable glass', PARITY_RESTORE_REF, GLASS_RANGE_REF, ['frontend/src', 'frontend/mobile', 'frontend/tests/parity', 'frontend/tests/mobile-surface-presets.test.js']);
    stageSnapshot('encryption settings sign-in continuation', GLASS_RANGE_REF, ENCRYPTION_CONTINUATION_REF, ['frontend/src', 'frontend/tests/parity', 'frontend/tests/mobile-surface-presets.test.js']);
    stageSnapshot('canonical Voice and Mail settings', ENCRYPTION_CONTINUATION_REF, CANONICAL_ADMIN_REF, ['frontend/src', 'frontend/tests/parity']);
    stageSnapshot('full-screen mobile direct conversations', CANONICAL_ADMIN_REF, FULL_BLEED_DM_REF, ['frontend/src', 'frontend/tests/parity']);
    stageSnapshot('rebuilt admin and Trust & Safety with legacy workflows', FULL_BLEED_DM_REF, ADMIN_REMAKE_REF, ['frontend/src', 'frontend/tests/parity']);
    stageSnapshot('route loading skeletons and visible admin navigation', ADMIN_REMAKE_REF, LOADING_AND_ADMIN_ENTRY_REF, ['frontend/src', 'frontend/client.html', 'frontend/tests/parity']);
    stageSnapshot('double-click and compact voice channel entry', LOADING_AND_ADMIN_ENTRY_REF, VOICE_ENTRY_REF, ['frontend/src', 'frontend/tests/parity']);
    stageSnapshot('Atlas, mobile profile sheet, message composer and expanded DM loading', VOICE_ENTRY_REF, MOBILE_POLISH_REF, ['frontend/src', 'frontend/tests/parity']);
    stageSnapshot('admin sign-in continuation and hosted endpoint recovery', MOBILE_POLISH_REF, ADMIN_ACCESS_REF, ['frontend/src', 'frontend/tests/parity']);
    stageSnapshot('shared Ember material across administration', ADMIN_ACCESS_REF, ADMIN_VISUAL_REF, ['frontend/src/screens']);
    stageSnapshot('opt-in Sketch Together activity', ADMIN_VISUAL_REF, SKETCH_REF, ['frontend/src']);
    stagePatch('Discover community templates', SKETCH_REF, TEMPLATES_REF, ['frontend/src', 'frontend/tests/parity/router.test.ts']);
    stagePatch('shared profile cards and ambience', TEMPLATES_REF, PROFILE_AMBIENCE_REF, ['frontend/src']);
    stagePatch('Slate and Paper appearance presets', PROFILE_AMBIENCE_REF, APPEARANCE_PRESETS_REF, ['frontend/src', 'frontend/tests/parity/appearance.test.ts']);
    stagePatch('Discover and Trust & Safety visual controls', APPEARANCE_PRESETS_REF, VISUAL_CONTROLS_REF, ['frontend/src']);
    stagePatch('typed homepage headlines', VISUAL_CONTROLS_REF, TYPED_HEADLINE_REF, ['public/js/site.js', 'public/css/workbench.css']);
    stageSnapshot('consistent public editorial pages', TYPED_HEADLINE_REF, EDITORIAL_SITE_REF, ['public']);
    stageSnapshot('status-aware error and reconnection screens', EDITORIAL_SITE_REF, RECOVERY_REF, ['frontend/src', 'frontend/packages/realtime.js', 'frontend/tests/parity', 'public/404.html', 'public/css/public-error.css', 'backend/src/http-error-page.js']);
    stageSnapshot('cohesive glass and approval gate compatibility', RECOVERY_REF, GLASS_REFINEMENT_REF, ['frontend/src', 'frontend/js/features/auth.js', 'public/js/auth-pages.js']);
    stageSnapshot('operator connection review in Approvals', GLASS_REFINEMENT_REF, CONNECTION_REVIEW_REF, ['frontend/src']);
    stageSnapshot('simpler demos and mobile public navigation', CONNECTION_REVIEW_REF, DEMO_POLISH_REF, ['public']);
    stageSnapshot('standalone developer portal', DEMO_POLISH_REF, STANDALONE_PORTAL_REF, ['frontend/src', 'frontend/scripts/stage-web.mjs', 'frontend/tests/parity', 'public/developers.html', 'public/developers/index.html']);
    stageSnapshot('RC3 controls and original ambience', STANDALONE_PORTAL_REF, RC3_REF, ['frontend/src', 'frontend/assets/music', 'public/changelog.html', 'public/css/site.css', 'backend/package.json']);
    stageSnapshot('RC4 grouped settings and compact DM inbox', RC3_REF, RC4_REF, ['frontend/src', 'frontend/tests/parity', 'public/changelog.html', 'backend/package.json']);
    stageSnapshot('RC5 graphite workspace lighting', RC4_REF, RC5_REF, ['frontend/src', 'frontend/tests/parity', 'public/changelog.html', 'backend/package.json']);
    stageSnapshot('RC6 translucent Ember glass and clear chrome', RC5_REF, RC6_REF, ['frontend/src', 'public/changelog.html', 'backend/package.json']);
    stageSnapshot('RC7 web app install and favicon assets', RC6_REF, RC7_REF, ['frontend/app.webmanifest', 'frontend/assets/trycord-assets/app', 'frontend/mobile/index.html', 'frontend/scripts/stage-web.mjs', 'public', 'backend/package.json']);
    stageSnapshot('RC8 messaging and accessibility', RC7_REF, RC8_REF, ['frontend/src', 'public/changelog.html', 'backend/package.json']);
    if (RC9_REF) stageSnapshot('RC9 Relay and interface', RC8_REF, RC9_REF, [
      'frontend',
      'backend/package.json',
      'backend/src/services/voice/relay-maps.json',
      'backend/src/services/voice/relay-motion.mjs',
      'backend/src/services/voice/relay-motion.d.mts',
      'public',
    ]);
    stageSnapshot('RC10 activity controls', RC9_REF, RC10_REF, ['frontend/src/screens/AdminConfiguration.tsx','frontend/release-names.json','backend/package.json','public/changelog.html']);
    stageSnapshot('RC11 administration categories', RC10_REF, RC11_REF, ['frontend/src/screens','frontend/release-names.json','backend/package.json','public/changelog.html']);
    stageSnapshot('RC12 Relay mobile and art', RC11_REF, RC12_REF, ['frontend','backend/package.json','backend/src/services/voice/relay-maps.json','backend/src/services/voice/relay-loadouts.json','backend/src/services/voice/relay-motion.mjs','backend/src/services/voice/relay-motion.d.mts','public/changelog.html']);
    stageSnapshot('RC13 Ember Foundry', RC12_REF, RC13_REF, [
      'frontend', 'backend/package.json', 'backend/src/services/voice/relay-maps.json',
      'backend/src/services/voice/relay-projectiles.mjs', 'backend/src/services/voice/relay-projectiles.d.mts',
      'public/changelog.html',
    ]);
  }
  const cwd = path.join(SRC, 'frontend');
  // Invoke npm through the platform shell only where npm is a .cmd shim.
  for (const args of [['ci', '--include=dev', '--no-audit', '--no-fund'], ['run', 'build']]) {
    execFileSync('npm', args, {
      cwd, stdio: 'inherit', shell: process.platform === 'win32',
      env: { ...process.env, TRYCORD_STATIC_MOUNT: APP_MOUNT },
    });
  }
  const index = fs.readFileSync(path.join(clientDir(), 'index.html'), 'utf8');
  if (!index.includes('<meta name="trycord-auth" content="app"')) {
    throw new Error('The frontend build did not produce the reworked web client.');
  }
}

function fingerprintHomeAssets(home) {
  const html = fs.readFileSync(home, 'utf8');
  const stamped = html.replace(/"(\/(?:css|js|media)\/[\w./-]+\.(?:css|js|webp|png|mp4))"/g, (_, url) => {
    const asset = path.join(DIST, url.slice(1));
    const hash = createHash('sha256').update(fs.readFileSync(asset)).digest('hex').slice(0, 12);
    const ext = path.extname(asset);
    const suffix = '.' + hash + ext;
    fs.copyFileSync(asset, asset.slice(0, -ext.length) + suffix);
    return '"' + url.slice(0, -ext.length) + suffix + '"';
  });
  // Keep the hashed URLs for older tabs, but don't depend on extra requests
  // to draw the homepage. Video files still load only after a visitor plays one.
  const styled = stamped.replace(/<link\s+rel="stylesheet"\s+href="(\/css\/[\w.-]+\.css)">/g, (_, url) => {
    const css = fs.readFileSync(path.join(DIST, url.slice(1)), 'utf8');
    if (/<\/style/i.test(css)) throw new Error('Homepage stylesheet cannot be embedded: ' + url);
    return '<style data-home-style="' + path.basename(url) + '">\n' + css + '\n</style>';
  });
  const embedded = styled.replace(/"(\/media\/[\w./-]+\.(?:png|webp))"/g, (_, url) => {
    const compact = path.join(DIST, 'media', 'ember-workspace-preview.webp');
    const file = url.startsWith('/media/ember-workspace-preview.') && fs.existsSync(compact)
      ? compact : path.join(DIST, url.slice(1));
    const mime = path.extname(file) === '.webp' ? 'image/webp' : 'image/png';
    return '"data:' + mime + ';base64,' + fs.readFileSync(file).toString('base64') + '"';
  });
  const iconPath = '/assets/trycord-assets/app/favicon.svg';
  const icon = fs.readFileSync(path.join(SRC, 'frontend', iconPath.slice(1))).toString('base64');
  fs.writeFileSync(home, embedded.replace('rel="icon" href="' + iconPath + '"', 'rel="icon" href="data:image/svg+xml;base64,' + icon + '"'));
}

function inlinePublicPageStyles() {
  for (const relative of fs.readdirSync(DIST, { recursive: true })) {
    if (relative.split(path.sep)[0] === 'app' || !relative.endsWith('.html')) continue;
    const file = path.join(DIST, relative);
    const html = fs.readFileSync(file, 'utf8');
    const styled = html.replace(/<link\s+rel="stylesheet"\s+href="(\/css\/[\w.-]+\.css)">/g, (_, url) => {
      const css = fs.readFileSync(path.join(DIST, url.slice(1)), 'utf8');
      if (/<\/style/i.test(css)) throw new Error('Public stylesheet cannot be embedded: ' + url);
      return '<style data-public-style="' + path.basename(url) + '">\n' + css + '\n</style>';
    });
    if (/<link\b[^>]*\brel=["']stylesheet["']/i.test(styled)) {
      throw new Error('An unbundled stylesheet remains on public page ' + relative);
    }
    if (styled !== html) fs.writeFileSync(file, styled);
  }
}

function build() {
  const publicSrc = path.join(SRC, 'public');
  buildClient();
  const clientSrc = clientDir();
  if (!fs.existsSync(publicSrc)) throw new Error('public/ missing from source at ' + publicSrc);
  if (!fs.existsSync(path.join(clientSrc, 'index.html'))) {
    throw new Error(path.basename(clientSrc) + '/index.html missing from source at ' + clientSrc);
  }
  if (fs.existsSync(path.join(clientSrc, 'app'))) {
    throw new Error(path.basename(clientSrc) + '/app exists; copying the client into dist/app/ would nest it');
  }

  // Clean rebuild: a stale file left behind by an older build is served
  // forever, which is how a removed page keeps answering requests.
  //
  // The tree is built into a directory of its own and moved into place at the
  // end, so a build that fails halfway leaves no tree at all rather than a
  // half-built one. A deploy that runs after a failed build then has
  // nothing to publish, and says so, instead of publishing the last
  // successful tree as if it were new.
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(DIST, { recursive: true });

  copyPublishedTree(publicSrc, DIST, { skipRoot: new Set(['tests', 'scripts', 'app']) });
  const errors = path.join(DIST, '_errors');
  const errorRenderer = path.join(SRC, 'backend', 'src', 'http-error-page.js');
  if (fs.existsSync(errorRenderer)) {
    fs.mkdirSync(errors, { recursive: true });
    fs.writeFileSync(path.join(errors, 'unavailable.html'), require(errorRenderer).errorDocument(503));
  }
  const app = path.join(DIST, 'app');
  fs.mkdirSync(app, { recursive: true });
  copyPublishedTree(clientSrc, app);

  // The public source has used both names for the homepage at various points,
  // so accept either rather than assuming one. Missing this silently produces
  // no index.html and takes the site root down with it.
  let homeFrom = null;
  for (const c of ['welcome.html', 'home.html']) {
    if (fs.existsSync(path.join(DIST, c))) { homeFrom = c; break; }
  }
  if (!homeFrom) {
    throw new Error('FATAL: no homepage found (looked for dist/welcome.html and dist/home.html)');
  }
  fingerprintHomeAssets(path.join(DIST, homeFrom));
  fs.copyFileSync(path.join(DIST, homeFrom), path.join(DIST, 'index.html'));
  process.stdout.write(`  index.html <- ${homeFrom}\n`);

  if (fs.existsSync(path.join(DIST, 'documentation.html'))) {
    fs.copyFileSync(path.join(DIST, 'documentation.html'), path.join(DIST, 'docs.html'));
  }

  // The public site uses the source assets. Compiled chunks belong only to /app/assets.
  copyPublishedTree(path.join(SRC, 'frontend', 'assets'), path.join(DIST, 'assets'));
  const webIcons = path.join(DIST, 'assets', 'trycord-assets', 'app');
  for (const [file, alias] of [['trycord-web-favicon.ico', 'favicon.ico'], ['trycord-touch-180.png', 'apple-touch-icon.png']]) {
    const source = path.join(webIcons, file);
    if (fs.existsSync(source)) fs.copyFileSync(source, path.join(DIST, alias));
  }
  // Keep the previous deployment's icon reachable for already-open tabs.
  if (REF === COMPATIBLE_REF) {
    fs.copyFileSync(path.join(DIST, 'assets', 'trycord-assets', 'app', 'favicon.svg'),
      path.join(app, 'assets', 'favicon-GBAbCnNy.svg'));
  }

  // Deployment-local page revisions. The product repo owns the canonical
  // public/; anything an operator of this deployment needs to say differently
  // lives in public-overrides/ and is laid over the top afterwards. Editing
  // dist/ directly would be discarded by the next build, which is how a
  // corrected legal page quietly reverts.
  applyOverrides(path.join(ROOT, 'public-overrides'));
  inlinePublicPageStyles();
  writeBaseHref(path.join(app, 'index.html'), APP_MOUNT);

  const appConfig = writeBackendConfig(path.join(app, 'backend.json'));
  writeHostedEndpoints(path.join(app, 'index.html'), appConfig);
  const mobileBackend = path.join(app, 'mobile', 'backend.json');
  if (fs.existsSync(mobileBackend)) writeBackendConfig(mobileBackend);
  // The public site reads the instance's API too - the demo and the community
  // directory - and on this deployment the site and the API are different
  // origins. The address the app was given is the address the site is given,
  // written here rather than left to whatever the product source happened to
  // carry, so the two cannot disagree.
  writeSiteBackendConfig(path.join(DIST, 'backend.json'));
}


// index.html loads its CSS and modules as ./css/app.css and ./js/app.js. A
// relative URL resolves against the document, so on /app/settings the browser
// asks for /app/settings/js/app.js, gets the shell back from the worker's SPA
// fallback, and the app never boots at all. Every deep link was a blank page.
//
// <base> is the standard fix: it tells the document what the mount is, so
// relative URLs resolve against it whichever route is on screen.
function writeBaseHref(dest, mount) {
  const html = fs.readFileSync(dest, 'utf8');
  if (/<base\b/i.test(html)) return;
  const at = html.indexOf('<head>');
  if (at < 0) throw new Error('FATAL: no <head> in ' + dest);
  const tag = '\n  <base href="' + mount + '/">\n';
  fs.writeFileSync(dest, html.slice(0, at + 6) + tag + html.slice(at + 6));
  process.stdout.write('  app/index.html: <base href="' + mount + '/">\n');
}

function applyOverrides(dir) {
  if (!fs.existsSync(dir)) return;
  let n = 0;
  const walk = (src) => {
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
      const s = path.join(src, e.name);
      const d = path.join(DIST, path.relative(dir, s));
      assertEntry(e, path.relative(dir, s));
      if (e.isDirectory()) { fs.mkdirSync(d, { recursive: true }); walk(s); continue; }
      // A stylesheet here freezes the site's design: the one that was in this
      // folder was a copy from months earlier, and it was laid over the
      // current one on every build. A change to the site's styles belongs in
      // the product, where the next build picks it up.
      if (e.name.endsWith('.css')) {
        throw new Error(
          'public-overrides/' + path.relative(dir, s) + ' is a stylesheet. '
          + 'It would freeze the site\'s design, and it is not noticed when it goes stale. '
          + 'Put the change in the product repository instead.',
        );
      }
      fs.mkdirSync(path.dirname(d), { recursive: true });
      fs.copyFileSync(s, d);
      n++;
    }
  };
  walk(dir);
  if (n) process.stdout.write(`  public-overrides: ${n} file(s)\n`);
}

// These defaults are for the hosted wrapper, not for self-hosted builds.
function requireHttpsOrigin(value, name) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password ||
    url.pathname !== '/' || url.search || url.hash) {
    throw new Error(name + ' must be an HTTPS origin without credentials or a path');
  }
  return url.origin;
}
const hostedOrigin = requireHttpsOrigin(process.env.TRYCORD_DEPLOY_ORIGIN || 'https://api.trycord.dev', 'TRYCORD_DEPLOY_ORIGIN');
const backup = requireHttpsOrigin(process.env.TRYCORD_BACKEND_URL || 'https://trycord-api.wispbyte.app', 'TRYCORD_BACKEND_URL');
const fallbackUrls = backup === hostedOrigin ? [] : [backup];

function writeBackendConfig(dest) {
  const existing = path.join(clientDir(), 'backend.json');
  const current = fs.existsSync(existing) ? JSON.parse(fs.readFileSync(existing, 'utf8')) : {};
  const out = { ...current, backendUrl: hostedOrigin, fallbackUrls, connectionSelector: true };
  fs.writeFileSync(dest, JSON.stringify(out, null, 2) + '\n');
  return out;
}

function writeHostedEndpoints(dest, { backendUrl, fallbackUrls, connectionSelector }) {
  const html = fs.readFileSync(dest, 'utf8');
  if (!html.includes('</head>')) throw new Error('App document has no head for hosted endpoint configuration.');
  const payload = JSON.stringify({ backendUrl, fallbackUrls, connectionSelector }).replace(/</g, '\\u003c');
  const tag = '<script type="application/json" id="trycord-hosted-endpoints">' + payload + '</script>';
  fs.writeFileSync(dest, html.replace('</head>', tag + '\n</head>'));
}

function writeSiteBackendConfig(dest) {
  fs.writeFileSync(dest, JSON.stringify({ backendUrl: hostedOrigin, fallbackUrls }, null, 2) + '\n');
}

// Never leave a stale deployable tree behind after a failed build.
fs.rmSync(DIST, { recursive: true, force: true });

const head = fetchSource();
try {
  build();
  if (REF === COMPATIBLE_REF) {
    const retained = protectRollout(ROOT);
    process.stdout.write('retained ' + retained + ' chunks for open tabs\n');
  }
  checkPublishedTree(DIST);
} catch (error) {
  fs.rmSync(DIST, { recursive: true, force: true });
  throw error;
}

// The tree says where it came from.
//
// The tree is committed and published by hand, so the question "is what I am
// about to publish the current product?" has to be answerable without
// reading the build's output. The marker is written into the tree, and the
// verifier reads it: a tree built from an older revision says so, and the
// deploy can say it out loud.
fs.writeFileSync(
  path.join(DIST, 'build-info.json'),
  JSON.stringify({ ref: REF, commit: head, releaseVersion: JSON.parse(fs.readFileSync(path.join(SRC, 'backend', 'package.json'), 'utf8')).version, ...(REF === COMPATIBLE_REF ? { authStyleCommit: AUTH_STYLE_REF, authMotionCommit: AUTH_MOTION_REF, startupCommit: STARTUP_REF, logoCommit: LOGO_REF, voiceOccupantsCommit: OCCUPANTS_REF, workspaceLoadCommit: WORKSPACE_LOAD_REF, expansionCommit: EXPANSION_REF, settingsCommit: SETTINGS_REF, showcaseCommit: SHOWCASE_REF, homeMediaCommit: HOME_MEDIA_REF, homeCopyCommit: HOME_COPY_REF, federatedRailCommit: FEDERATED_RAIL_REF, hostedPickerCommit: HOSTED_PICKER_REF, homeHeadlineCommit: HOME_HEADLINE_REF, authExperienceCommit: AUTH_EXPERIENCE_REF, appPolishCommit: APP_POLISH_REF, adminFederationCommit: ADMIN_FEDERATION_REF, botInstallCommit: BOT_INSTALL_REF, mobileInboxCommit: MOBILE_INBOX_REF, settingsUxCommit: SETTINGS_UX_REF, dmBubblesCommit: DM_BUBBLES_REF, earnedBadgesCommit: EARNED_BADGES_REF, emberRestoreCommit: EMBER_RESTORE_REF, parityRestoreCommit: PARITY_RESTORE_REF, glassRangeCommit: GLASS_RANGE_REF, encryptionContinuationCommit: ENCRYPTION_CONTINUATION_REF, canonicalAdminCommit: CANONICAL_ADMIN_REF, fullBleedDmCommit: FULL_BLEED_DM_REF, adminRemakeCommit: ADMIN_REMAKE_REF, loadingAdminEntryCommit: LOADING_AND_ADMIN_ENTRY_REF, voiceEntryCommit: VOICE_ENTRY_REF, mobilePolishCommit: MOBILE_POLISH_REF, adminAccessCommit: ADMIN_ACCESS_REF, adminVisualCommit: ADMIN_VISUAL_REF, sketchCommit: SKETCH_REF, templatesCommit: TEMPLATES_REF, profileAmbienceCommit: PROFILE_AMBIENCE_REF, appearancePresetsCommit: APPEARANCE_PRESETS_REF, visualControlsCommit: VISUAL_CONTROLS_REF, typedHeadlineCommit: TYPED_HEADLINE_REF, editorialSiteCommit: EDITORIAL_SITE_REF, recoveryCommit: RECOVERY_REF, glassRefinementCommit: GLASS_REFINEMENT_REF, connectionReviewCommit: CONNECTION_REVIEW_REF, demoPolishCommit: DEMO_POLISH_REF, standalonePortalCommit: STANDALONE_PORTAL_REF, rc3Commit: RC3_REF, rc4Commit: RC4_REF, rc5Commit: RC5_REF, rc6Commit: RC6_REF, rc7Commit: RC7_REF, rc8Commit: RC8_REF, ...(RC9_REF ? { rc9Commit: RC9_REF } : {}), rc10Commit: RC10_REF, rc11Commit: RC11_REF, rc12Commit: RC12_REF, rc13Commit: RC13_REF, adminClientCommit: ADMIN_CLIENT_REF } : {}),
    builtAt: new Date().toISOString() }, null, 2) + '\n',
);

const n = fs.readdirSync(DIST, { recursive: true }).filter((f) => fs.statSync(path.join(DIST, f)).isFile()).length;
process.stdout.write(`\ndist/: ${n} files (source ${head})\n`);
process.stdout.write('now run: node verify-dist.js\n');
