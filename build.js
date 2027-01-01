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
const COMPATIBLE_REF = '70e278f6cf76a13ccf6bf3aa5baea4b8a7c35815';
const DEPLOY_REF = '00e47f50318038b2f4f6b1ca94b4c7d23a0b82fc';
const ACTIVITY_TITLE_PLATES_REF = '76645f37db443aeb81e087732db105598375ca5e';
const APP_WINTER_REF = '589268765a7c6c07651daf94cbb451787c5a840f';
const EARLY_WINTER_REF = '5ffd3c50e9c25f46a691670649104ba0e2fce297';
const WINTER_GARLAND_REF = '40901f7c60ea5b34c51ac7d66c2965a4faa0ac0d';
const SIGNIN_INSTANCE_REF = '27093bd79877496f8c00ccc15b7ea8b97ee3a7af';
const STANDALONE_APP_PORTAL_REF = '7ee08e62b14658cbe95163d882a4a24d60f50edf';
const WEB_REFINEMENTS_REF = '45a275a5f7e7fb49b8b8d10cb5b6dbbaa3a981d5';
const IPHONE_HOME_SCREEN_REF = 'f7b511c5a5e13983a0f608b65b581ef095674db9';
const CLIENT_TOAST_REF = 'ff5ddc356c7ab27f4aa30086dc3357c3f30c0881';
const MARKETPLACE_BUILDER_REF = 'aac20e1d2445f7f8f13adaf3f6cf27350bc4f71b';
const PAGE_RELIABILITY_REF = '4e4cfedd50dad9b8757ea779e8b7b780dd14aec2';
const PAGE_PUBLISH_REF = 'c3a7e0cdf4a819b4e82a8ece792ad69b2f139c90';
const CUSTOM_HTML_REF = 'fdae27eac1c28d967a915b3b8ae819741c18a97d';
const SMP_HOMEPAGE_REF = 'ff7e0a100f680d59d7bed330a2f643d5c2f1525f';
const SUPPORT_WORKSPACE_REF = '46f4c52afcd69cd0fd003128531d71c1df64c73e';
const ADMIN_FEATURE_SWITCHES_REF = 'da68822452cacb6ee383c4ac44339e8ebb36ead3';
// The integrated product now carries the invite implementation; do not replay legacy overlays.
const INVITE_DEPLOY_REF = '410bd17702a6c3e7d07c24389b7e5a7240718621';
const REF = process.env.TRYCORD_REF || INVITE_DEPLOY_REF;
const AUTH_STYLE_REF = '9755509bb19d2d439e6fd9335ad594fe631dc5ba';
const AUTH_MOTION_REF = '001e10e001634de1939a3dfbf5ceef32013ba68c';
const STARTUP_REF = '5a84c8011daadb2198ce3f0b4e8d3a28b08ad29b';
const LOGO_REF = '0f5ed1d269cdb23ad7b5cae0cb9b75d03b35ed69';
const OCCUPANTS_REF = '151cb19a832bf1b5918d02a1df01c92cb327034f';
const WORKSPACE_LOAD_REF = '7e733b8a43de8385fb2f61170cb0e05bcb34b769';
const EXPANSION_REF = 'c52fb495b3bdeee4733483c3c2bd9caf4e96f90f';
const SETTINGS_REF = 'd4729a0fd65cdef5093dc7c8813bae1e0caf0885';
const SHOWCASE_REF = '7261fffd7207450c511ede3ba5e4a6c0aeb4ce65';
const HOME_MEDIA_REF = 'c3ea93b4c1d0793527c96f4069bf9c126c219e1c';
const HOME_COPY_REF = 'f6c56b87feab985eaa1716c1e0c69784475e8ba3';
const FEDERATED_RAIL_REF = '709b6a6f53681543d788094ed9865c532a28ea79';
const HOSTED_PICKER_REF = '23b0317521ddd62e5e2735cbc6dacb13ab8994e5';
const HOME_HEADLINE_REF = '63ae130e9ab7e0fb788af526523b2f432e33756b';
const AUTH_EXPERIENCE_REF = '8c1e0756cf295945d31366e743c3f75a03f75673';
const APP_POLISH_REF = '57a141d718070e45e717f85e679575e4dedf4b9b';
const ADMIN_FEDERATION_REF = 'f26cf4a0bae4ba201a8ae23cbf500cf62ddeefeb';
const BOT_INSTALL_REF = 'a078e5f4bb5215e49efed9349c8abe96b3fefe5e';
const MOBILE_INBOX_REF = 'e8afbc7a6e8372e805aa55520ad4a12c2e5c75d7';
const SETTINGS_UX_REF = '6cf2f90de1fbd19f0c9a71f4ef4a6613a654079d';
const DM_BUBBLES_REF = 'a2db0035471be8965f8505a88f59c2cd266622b1';
const EARNED_BADGES_REF = 'c8d9ea5b450722134c0f42b0dbfb773e2d3b4a39';
const EMBER_RESTORE_REF = '3b590ef9e65d7af2e99df2200532529bd150f009';
const PARITY_RESTORE_REF = '375b1c98ff3035a554df4589a340e2d5462c2ee5';
const GLASS_RANGE_REF = '1863eee6e6cd5aae2eff6dc006e088bea3ba14d4';
const ENCRYPTION_CONTINUATION_REF = 'c1b437c97d2a3978b46271a3cb3282ae57ef8e06';
const CANONICAL_ADMIN_REF = 'cc8de3ae13c84d7f43462292d9dc2e93d6f8cd78';
const FULL_BLEED_DM_REF = '207db90f65c912fca0c360ca9c697096b9896e11';
const ADMIN_REMAKE_REF = 'fb9f90fc70714fb1fe541ab370e278f7499fa5d5';
const LOADING_AND_ADMIN_ENTRY_REF = '304a5234b964d9a2f9884a244c03ca71e50e0625';
const VOICE_ENTRY_REF = '5c6a7b7f9c4154250e1b662d3576cd8a0c620ae4';
const MOBILE_POLISH_REF = 'da732103dc4851c447a0def2bc77a5891d03f551';
const ADMIN_ACCESS_REF = '76faf76ee66239a44df6d72570affa91514b7bfd';
const ADMIN_VISUAL_REF = '0eb488dec0cc4a1b7c59e7519517e6997529419d';
const SKETCH_REF = '000f11cf3cc2cb00ea0ac563395fc232833caee5';
const TEMPLATES_REF = 'f54aa08d2033b8f7ac43c26b910ae2c5687bc86f';
const PROFILE_AMBIENCE_REF = '292242ed92e9da0d31452b65218325d7ed0b3623';
const APPEARANCE_PRESETS_REF = 'c86c60c298536c4c1b0aefd348ea9ce333ab10fb';
const VISUAL_CONTROLS_REF = '97dc899265964de1e46d2443fd8af78342b1e274';
const TYPED_HEADLINE_REF = '8a3b5b8abd8b64042c04361061f19fc0dabfdf2c';
const EDITORIAL_SITE_REF = 'c3efdd0c08e1b44c0f667434aadcdf1b788e965f';
const RECOVERY_REF = '6382f0a543d7831f7622a263a30a306567eda774';
const GLASS_REFINEMENT_REF = '6c145a31ef1af98f481afdb4fdb73320fcab9b78';
const CONNECTION_REVIEW_REF = 'fa77f86a1f00e90b998cb23c5cfb6743e531507e';
const DEMO_POLISH_REF = '6a064e92473cfa888de4f1961a82b44c2e227870';
const STANDALONE_PORTAL_REF = '6f9772bd25ad3d78b3a5f1553d24cb8f72412835';
const RC3_REF = '74d468032e9ff00bff48caae25c75c86bf21e150';
const RC4_REF = '92c161babad6b389181ac580e7c68bd8dcdabdc6';
const RC5_REF = '6e1b986ca17c323a41ac88b3344565253d69faa7';
const RC6_REF = 'b34b9ed5df7be8ab967807b8b71fced009929ed6';
const RC7_REF = 'f21c46bf0068acf23b5a1ad5ac43f4a0709feae1';
const RC8_REF = '68b9e741eed9b4573cf7f6d845faa1e376b107eb';
// Pin the integrated product commit here when promoting RC9. Overrides are for local verification.
const RC9_REF = process.env.TRYCORD_RC9_REF || 'e21f1a62b0f4e0e3857f8e2fa69d8fe5052b3de4';
if (RC9_REF && !/^[a-f0-9]{40}$/.test(RC9_REF)) throw new Error('TRYCORD_RC9_REF must be an exact product commit.');
const RC10_REF = process.env.TRYCORD_RC10_REF || 'e565fe6497134d3d89b0f4874cba9a0bfae8357c';
if (!/^[a-f0-9]{40}$/.test(RC10_REF)) throw new Error('TRYCORD_RC10_REF must be an exact product commit.');
const RC11_REF = process.env.TRYCORD_RC11_REF || 'd144becc41d2b450ee81f7897064f5efda800c62';
if (!/^[a-f0-9]{40}$/.test(RC11_REF)) throw new Error('TRYCORD_RC11_REF must be an exact product commit.');
const RC12_REF = process.env.TRYCORD_RC12_REF || '67e0e3b5c0bc4b6117795a3c3394c0761bd3257d';
if (!/^[a-f0-9]{40}$/.test(RC12_REF)) throw new Error('TRYCORD_RC12_REF must be an exact product commit.');
const RC13_REF = process.env.TRYCORD_RC13_REF || 'e0a75fc116d2c55e0b33b8857fbc571098253c11';
if (!/^[a-f0-9]{40}$/.test(RC13_REF)) throw new Error('TRYCORD_RC13_REF must be an exact product commit.');
const RC14_REF = process.env.TRYCORD_RC14_REF || '80a6b478da23eb7d812331a87b5352b5b294cc3d';
if (!/^[a-f0-9]{40}$/.test(RC14_REF)) throw new Error('TRYCORD_RC14_REF must be an exact product commit.');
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
const ADMIN_CLIENT_REF = '885f93efb68b790e81ebcc4bbafee3bfd0fdba5c';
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
    stageSnapshot('RC14 Tempered Signal', RC13_REF, RC14_REF, [
      'frontend', 'backend/package.json', 'public/changelog.html',
      ...['andromeda/campaign','andromeda/galaxy','blackout/scenario','bridge/simulation',
        'containment/scenario','sovereign/scenario','velocity/race'].flatMap(engine =>
        ['.mjs','.d.mts'].map(ext => 'backend/src/services/activities/' + engine + ext)),
      'backend/src/services/activities/bridge/sessions.d.mts',
      'backend/src/services/voice/relay-loadouts.json',
      'backend/src/services/voice/relay-projectiles.mjs', 'backend/src/services/voice/relay-projectiles.d.mts',
    ]);
  }
  // Keep the deployed app on its compatibility pin, while preventing the
  // next default build from restoring the withdrawn promotional covers.
  if (REF === DEPLOY_REF) {
    stagePatch('public policy and draft session reliability', PAGE_RELIABILITY_REF + '^', PAGE_RELIABILITY_REF, [
      'frontend/src/platform/api.ts', 'frontend/src/screens/AdminPublicPages.tsx', 'frontend/packages/api.js',
      'frontend/release-names.json', 'backend/package.json',
      'public/css/public-ground.css', 'public/terms.html', 'public/privacy.html',
      'public/instances-terms.html', 'public/security.html', 'public/trust-and-safety.html',
    ]);
    stagePatch('public page publishing RC18', PAGE_RELIABILITY_REF, PAGE_PUBLISH_REF, [
      'frontend/src/screens/AdminPublicPages.tsx', 'frontend/js/features/pageOperatorPrompts.js',
      'frontend/release-names.json', 'backend/package.json',
      'public/js/public-api.js', 'public/js/site.js',
    ]);
    stagePatch('isolated Custom HTML blocks RC19', PAGE_PUBLISH_REF, CUSTOM_HTML_REF, [
      'frontend/js/features/pageSource.js', 'frontend/js/features/pageOperatorPrompts.js',
      'frontend/src/screens/AdminPageBlockEditor.tsx', 'frontend/src/screens/AdminPageBlocks.tsx',
      'frontend/src/screens/AdminPublicPages.tsx', 'frontend/release-names.json', 'backend/package.json',
      'public/js/site.js', 'public/support.html', 'public/css/site.css',
    ]);
    const nativeObservatory = fs.readFileSync(path.join(ROOT, 'patches', 'observatory-native-navigation.patch'));
    execFileSync('git', ['-C', SRC, 'apply', '--check', '--index'], { input: nativeObservatory });
    execFileSync('git', ['-C', SRC, 'apply', '--index'], { input: nativeObservatory });
    stagePatch('activity title plates', ACTIVITY_TITLE_PLATES_REF + '^', ACTIVITY_TITLE_PLATES_REF, [
      'frontend/src/screens/ActivitiesDirectory.tsx',
      'frontend/src/screens/activities-directory.css',
    ]);
    stagePatch('app-wide winter decoration', APP_WINTER_REF + '^', APP_WINTER_REF, [
      'frontend/src/app/App.tsx',
      'frontend/src/features/appearance/WinterAppDecor.tsx',
      'frontend/src/features/appearance/winter-app-decor.css',
      'frontend/src/features/community/WinterCommunityGlass.tsx',
      'frontend/src/platform/useWinterSeason.ts',
      'frontend/tests/parity/winter-community-glass.test.tsx',
    ]);
    stagePatch('early Christmas start', EARLY_WINTER_REF + '^', EARLY_WINTER_REF, [
      'frontend/src/platform/appearancePreset.ts',
      'frontend/tests/parity/appearance.test.ts',
      'frontend/tests/parity/winter-community-glass.test.tsx',
    ]);
    stagePatch('winter garland', WINTER_GARLAND_REF + '^', WINTER_GARLAND_REF, [
      'frontend/src/features/appearance/WinterAppDecor.tsx',
      'frontend/src/features/appearance/winter-app-decor.css',
      'frontend/tests/parity/winter-community-glass.test.tsx',
    ]);
    stagePatch('encryption warning presentation', CLIENT_TOAST_REF + '^', CLIENT_TOAST_REF, [
      'frontend/js/ui/encrypted.js',
      'frontend/js/ui/encryption-send-toast.d.ts',
      'frontend/js/ui/encryption-send-toast.js',
      'frontend/src/styles/base.css',
      'frontend/tests/parity/encryption-send-toast.test.tsx',
    ]);
    stagePatch('private Marketplace layout builder', MARKETPLACE_BUILDER_REF + '^', MARKETPLACE_BUILDER_REF, [
      'frontend/src/features/community/CommunityTemplateBuilder.tsx',
      'frontend/src/features/community/CommunityTemplateLayoutPreview.tsx',
      'frontend/src/features/community/CommunityTemplateMarket.tsx',
      'frontend/src/features/community/community-template-builder.css',
    ]);
    stagePatch('dashboard feature switches', ADMIN_FEATURE_SWITCHES_REF + '^', ADMIN_FEATURE_SWITCHES_REF, [
      'frontend/src/screens/AdminConfiguration.tsx',
      'frontend/src/screens/admin-configuration.css',
    ]);
    stagePatch('sign-in instance picker', SIGNIN_INSTANCE_REF + '^', SIGNIN_INSTANCE_REF, [
      'frontend/src/features/connection/ConnectionSelector.tsx',
      'frontend/src/features/connection/connection-selector.css',
      'frontend/src/screens/SignIn.tsx',
    ]);
    stagePatch('iPhone Home Screen presentation', IPHONE_HOME_SCREEN_REF + '^', IPHONE_HOME_SCREEN_REF, [
      'frontend/src/app/iphone-communities.css',
      'frontend/src/app/iphone-web-app.css',
      'frontend/src/features/dms/iphone-installed-messages.css',
      'frontend/src/features/settings/IPhoneHomeScreenGuide.tsx',
      'frontend/src/features/settings/SettingsSurface.tsx',
      'frontend/src/features/settings/settings-iphone.css',
      'frontend/src/platform/iphoneWebApp.ts',
      'frontend/src/screens/AppearanceSettings.tsx',
      'frontend/src/screens/ChannelPages.tsx',
      'frontend/src/screens/CommunityOverview.tsx',
      'frontend/src/screens/DirectMessages.tsx',
      'frontend/src/screens/DmConversation.tsx',
      'frontend/src/screens/NotificationSettings.tsx',
      'frontend/src/screens/PageDirectory.tsx',
      'frontend/src/screens/SettingsIndex.tsx',
    ]);
    // This compatibility pin predates the product localization rewrite of Shell.
    // Apply the equivalent navigation changes without bringing new language APIs.
    const hostedShell = fs.readFileSync(path.join(ROOT, 'patches', 'iphone-home-screen-shell.patch'));
    execFileSync('git', ['-C', SRC, 'apply', '--check', '--index'], { input: hostedShell });
    execFileSync('git', ['-C', SRC, 'apply', '--index'], { input: hostedShell });
    stagePatch('iPhone inbox, DM audio, and template search', WEB_REFINEMENTS_REF + '^', WEB_REFINEMENTS_REF, [
      'frontend/src/app/Shell.tsx',
      'frontend/src/app/iphone-web-app.css',
      'frontend/src/features/community/CommunityTemplateMarket.tsx',
      'frontend/src/features/community/community-template-browse.css',
      'frontend/src/features/dms/iphone-installed-messages.css',
      'frontend/src/features/voice/DmVideoCall.tsx',
      'frontend/src/features/voice/IPhoneVoicePill.tsx',
      'frontend/src/features/voice/dm-call.css',
      'frontend/src/features/voice/iphone-voice-pill.css',
      'frontend/src/screens/DirectMessages.tsx',
    ]);
    stagePatch('standalone App Portal at /developers/', STANDALONE_APP_PORTAL_REF + '^', STANDALONE_APP_PORTAL_REF, [
      'frontend/scripts/stage-web.mjs',
      'frontend/src/app/App.tsx',
      'frontend/src/platform/router.ts',
      'frontend/src/screens/DeveloperConsole.tsx',
      'frontend/src/screens/developer-console.css',
    ]);
    stagePatch('centered Custom HTML and support workspace RC21', CUSTOM_HTML_REF, SUPPORT_WORKSPACE_REF, [
      'frontend/src/features/support/SupportDesk.tsx', 'frontend/src/features/support/support-desk.css',
      'frontend/src/platform/router.ts', 'frontend/src/platform/supportLinks.ts', 'frontend/src/screens/AdminPageBlockEditor.tsx',
      'frontend/mobile/js/views/tools.js', 'frontend/release-names.json', 'backend/package.json',
      'public/css/site.css', 'public/home.html', 'public/support.html', 'public/template.html',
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
    // Only the selected chapter needs its screenshot; keep tour images lazy.
    if (url.startsWith('/media/tour/')) return '"' + url + '"';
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
  // Scope this new homepage feature to static banner assets. The pinned app
  // and Activities chunks remain unchanged.
  for (const name of ['announcement-banner.js', 'home-announcements.js']) {
    fs.copyFileSync(path.join(ROOT, 'announcement-public', name), path.join(DIST, 'js', name));
  }
  fs.copyFileSync(path.join(ROOT, 'announcement-public', 'home-announcements.css'), path.join(DIST, 'css', 'home-announcements.css'));
  // Version the imported module as well as the homepage entry. A cached old
  // announcement renderer must not run with a newer entry document.
  const publicBanner = fs.readFileSync(path.join(DIST, 'js', 'announcement-banner.js'));
  const publicBannerName = 'announcement-banner.' + createHash('sha256').update(publicBanner).digest('hex').slice(0,12) + '.js';
  fs.writeFileSync(path.join(DIST,'js',publicBannerName),publicBanner);
  const publicEntry = path.join(DIST,'js','home-announcements.js');
  fs.writeFileSync(publicEntry, fs.readFileSync(publicEntry,'utf8').replace('./announcement-banner.js','./'+publicBannerName));

  const homepage = path.join(DIST, homeFrom);
  const originalHome = fs.readFileSync(homepage, 'utf8');
  if (!originalHome.includes('<header class="site-header">') || !originalHome.includes('/js/public-api.js') || !originalHome.includes('</head>')) throw new Error('Review announcement banner insertion for the changed homepage.');
  let announcementHome = originalHome;
  if (!announcementHome.includes('/css/home-announcements.css')) announcementHome = announcementHome.replace('</head>', '  <link rel="stylesheet" href="/css/home-announcements.css">\n</head>');
  if (!announcementHome.includes('id="public-announcements"')) announcementHome = announcementHome.replace('<header class="site-header">', '<section id="public-announcements" aria-label="Public announcements" hidden></section>\n  <header class="site-header">');
  if (!announcementHome.includes('/js/home-announcements.js')) announcementHome = announcementHome.replace('<script src="/js/public-api.js"></script>', '<script src="/js/public-api.js"></script>\n  <script type="module" src="/js/home-announcements.js"></script>');
  fs.writeFileSync(homepage, announcementHome);
  // The announcement markup and stylesheet are assets of the exact reviewed product commit.
  ensurePinnedCommit(SMP_HOMEPAGE_REF);
  const smpSource = execFileSync('git', ['-C', SRC, 'show', SMP_HOMEPAGE_REF + ':public/home.html'], {encoding:'utf8'});
  const smpMarkup = smpSource.match(/<aside class="smp-news"[\s\S]*?<\/aside>/)?.[0];
  if (!smpMarkup) throw new Error('Trycord SMP announcement markup missing from product pin');
  fs.writeFileSync(path.join(DIST,'css','smp-announcement.css'),execFileSync('git',['-C',SRC,'show',SMP_HOMEPAGE_REF+':public/css/smp-announcement.css']));
  let smpHomepage = fs.readFileSync(homepage,'utf8');
  if (!smpHomepage.includes('class="smp-news"')) {
    const anchor = '    </section>\n    <div class="wrap workbench-stage-wrap">';
    if (!smpHomepage.includes(anchor)) throw new Error('Review Trycord SMP notice placement on the updated homepage');
    smpHomepage=smpHomepage.replace(anchor,'      '+smpMarkup+'\n'+anchor);
  }
  if (!smpHomepage.includes('/css/smp-announcement.css')) smpHomepage=smpHomepage.replace('</head>','<link rel="stylesheet" href="/css/smp-announcement.css">\n</head>');
  fs.writeFileSync(homepage,smpHomepage);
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
const retainedAnnouncementAssets = [];
for (const [dir,pattern] of [
  ['js', /^(?:home-announcements|announcement-banner)\.([a-f0-9]{12})\.js$/],
  ['css', /^home-announcements\.([a-f0-9]{12})\.css$/],
  ['announcement-runtime', /^(?:app-entry|announcement-banner|session|manager-startup)[.-]([a-f0-9]{12})\.js$/],
]) {
  const folder=path.join(DIST,dir);
  if(!fs.existsSync(folder))continue;
  for(const name of fs.readdirSync(folder).filter(n=>pattern.test(n)).slice(-24)){
    const file=path.join(folder,name);
    if(!fs.statSync(file).isFile() || fs.statSync(file).size>256*1024)continue;
    const bytes=fs.readFileSync(file);
    if(createHash('sha256').update(bytes).digest('hex').slice(0,12)===name.match(pattern)[1])retainedAnnouncementAssets.push({dir,name,bytes});
  }
}
fs.rmSync(DIST, { recursive: true, force: true });

const head = fetchSource();
try {
  build();
  if (REF === DEPLOY_REF || REF === COMPATIBLE_REF || REF === INVITE_DEPLOY_REF) {
    const retained = protectRollout(ROOT);
    process.stdout.write('retained ' + retained + ' chunks for open tabs\n');
  }
  // Release the independently built Developer Portal without rebuilding chat assets for portal-only changes.
  fs.cpSync(path.join(ROOT, 'portal-runtime'), path.join(DIST, 'portal-runtime'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'install-runtime'), path.join(DIST, 'install-runtime'), { recursive: true });
  // The admin-only Observatory is compiled separately from the Activities and
  // chat trees; do not rebuild or publish game assets for a console update.
  fs.cpSync(path.join(ROOT, 'observatory-runtime'), path.join(DIST, 'observatory-runtime'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'system-monitor-runtime'), path.join(DIST, 'system-monitor-runtime'), { recursive: true });
  for (const appHtml of ['app/index.html', 'app/mobile/index.html']) {
    const file = path.join(DIST, appHtml);
    const html = fs.readFileSync(file, 'utf8');
    const tag = '<script defer src="/observatory-runtime/admin-entry.js"></script>';
    if (!html.includes('</head>')) throw new Error('Missing app head for Observatory entry');
    const monitorTag = '<script defer src="/system-monitor-runtime/admin-entry.js"></script>';
    const tags = [tag, monitorTag].filter(entry => !html.includes(entry));
    if (tags.length) fs.writeFileSync(file, html.replace('</head>', tags.join('\n') + '\n</head>'));
  }
  // The legacy phone admin module uses a different view tree. Its reviewed
  // overlay adds a permission-checked native row without rebuilding chat/games.
  const mobileAdmin = path.join(DIST, 'app/mobile/js/views/admin.js');
  const mobileOverlay = path.join(ROOT, 'observatory-runtime-src/mobile-admin.js');
  const baseline = '82fede3780a603edaa6517dc0b81256d5825d1c60dc9d921ed5331bfe52d00de';
  const overlay = fs.readFileSync(mobileOverlay);
  const currentMobile = fs.readFileSync(mobileAdmin);
  const hashMobile = require('node:crypto').createHash('sha256').update(currentMobile).digest('hex');
  if (REF === INVITE_DEPLOY_REF) {
    // The pinned integrated source now includes native Observatory and System
    // Monitor links and the newer announcement manager. Do not overwrite it
    // with the older overlay (that would remove working functionality).
    const integratedHash = 'e099c0d3f439fa0deb8b8686970468b9bf409f1bc2c980209dd151bacf6595df';
    if (hashMobile !== integratedHash) throw new Error('Review the integrated mobile operator module.');
  } else {
    if (hashMobile !== baseline && !currentMobile.equals(overlay)) {
      throw new Error('Review the mobile admin Observatory link against the changed mobile module before deployment.');
    }
    fs.writeFileSync(mobileAdmin, overlay);
  }
  fs.cpSync(path.join(ROOT, 'announcement-runtime'), path.join(DIST, 'announcement-runtime'), { recursive: true });
  // Deliver the small floating material with the app document itself so a
  // blocked or slow stylesheet request cannot turn it back into a solid bar.
  const announcementRoot = path.join(DIST,'announcement-runtime');
  const announcementCss = ['announcement-surfaces.css','app-banner.css'].map(name=>fs.readFileSync(path.join(announcementRoot,name),'utf8')).join('\n');
  if (/<\/style/i.test(announcementCss)) throw new Error('Invalid announcement stylesheet');
  let announcementEntry = fs.readFileSync(path.join(announcementRoot,'app-entry.js'),'utf8');
  for (const name of ['announcement-banner.js','session.js']) {
    const source = fs.readFileSync(path.join(announcementRoot,name));
    const versioned = name.slice(0,-3)+'.'+createHash('sha256').update(source).digest('hex').slice(0,12)+'.js';
    fs.writeFileSync(path.join(announcementRoot,versioned),source);
    announcementEntry = announcementEntry.replace('./'+name,'./'+versioned);
  }
  const announcementEntryName = 'app-entry.'+createHash('sha256').update(announcementEntry).digest('hex').slice(0,12)+'.js';
  fs.writeFileSync(path.join(announcementRoot,announcementEntryName),announcementEntry);
  const managerDocument = path.join(announcementRoot,'manager.html');
  let managerHtml = fs.readFileSync(managerDocument,'utf8');
  for (const name of ['announcement-surfaces.css','manager.css']) {
    const css = fs.readFileSync(path.join(announcementRoot,name),'utf8');
    if (/<\/style/i.test(css)) throw new Error('Invalid announcement manager stylesheet');
    const link = '<link rel="stylesheet" href="/announcement-runtime/'+name+'">';
    if (!managerHtml.includes(link)) throw new Error('Announcement manager stylesheet reference missing: '+name);
    managerHtml=managerHtml.replace(link,'<style data-announcement-manager-style="'+name+'">'+css+'</style>');
  }
  fs.writeFileSync(managerDocument,managerHtml);


  for (const name of ['app/index.html','app/mobile/index.html']) {
    const file = path.join(DIST,name);
    const html = fs.readFileSync(file,'utf8');
    const tags = '<style data-announcement-style>\n'+announcementCss+'\n</style>\n<script type="module" src="/announcement-runtime/'+announcementEntryName+'"></script>';
    if (!html.includes('</head>')) throw new Error('Missing app head for announcement banners');
    fs.writeFileSync(file,html.replace('</head>',tags+'\n</head>'));
  }
  for (const {dir,name,bytes} of retainedAnnouncementAssets) {
    const file=path.join(DIST,dir,name);
    if(!fs.existsSync(file))fs.writeFileSync(file,bytes);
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
  JSON.stringify({ ref: REF, commit: head, releaseVersion: JSON.parse(fs.readFileSync(path.join(SRC, 'backend', 'package.json'), 'utf8')).version, ...(REF === COMPATIBLE_REF ? { authStyleCommit: AUTH_STYLE_REF, authMotionCommit: AUTH_MOTION_REF, startupCommit: STARTUP_REF, logoCommit: LOGO_REF, voiceOccupantsCommit: OCCUPANTS_REF, workspaceLoadCommit: WORKSPACE_LOAD_REF, expansionCommit: EXPANSION_REF, settingsCommit: SETTINGS_REF, showcaseCommit: SHOWCASE_REF, homeMediaCommit: HOME_MEDIA_REF, homeCopyCommit: HOME_COPY_REF, federatedRailCommit: FEDERATED_RAIL_REF, hostedPickerCommit: HOSTED_PICKER_REF, homeHeadlineCommit: HOME_HEADLINE_REF, authExperienceCommit: AUTH_EXPERIENCE_REF, appPolishCommit: APP_POLISH_REF, adminFederationCommit: ADMIN_FEDERATION_REF, botInstallCommit: BOT_INSTALL_REF, mobileInboxCommit: MOBILE_INBOX_REF, settingsUxCommit: SETTINGS_UX_REF, dmBubblesCommit: DM_BUBBLES_REF, earnedBadgesCommit: EARNED_BADGES_REF, emberRestoreCommit: EMBER_RESTORE_REF, parityRestoreCommit: PARITY_RESTORE_REF, glassRangeCommit: GLASS_RANGE_REF, encryptionContinuationCommit: ENCRYPTION_CONTINUATION_REF, canonicalAdminCommit: CANONICAL_ADMIN_REF, fullBleedDmCommit: FULL_BLEED_DM_REF, adminRemakeCommit: ADMIN_REMAKE_REF, loadingAdminEntryCommit: LOADING_AND_ADMIN_ENTRY_REF, voiceEntryCommit: VOICE_ENTRY_REF, mobilePolishCommit: MOBILE_POLISH_REF, adminAccessCommit: ADMIN_ACCESS_REF, adminVisualCommit: ADMIN_VISUAL_REF, sketchCommit: SKETCH_REF, templatesCommit: TEMPLATES_REF, profileAmbienceCommit: PROFILE_AMBIENCE_REF, appearancePresetsCommit: APPEARANCE_PRESETS_REF, visualControlsCommit: VISUAL_CONTROLS_REF, typedHeadlineCommit: TYPED_HEADLINE_REF, editorialSiteCommit: EDITORIAL_SITE_REF, recoveryCommit: RECOVERY_REF, glassRefinementCommit: GLASS_REFINEMENT_REF, connectionReviewCommit: CONNECTION_REVIEW_REF, demoPolishCommit: DEMO_POLISH_REF, standalonePortalCommit: STANDALONE_PORTAL_REF, rc3Commit: RC3_REF, rc4Commit: RC4_REF, rc5Commit: RC5_REF, rc6Commit: RC6_REF, rc7Commit: RC7_REF, rc8Commit: RC8_REF, ...(RC9_REF ? { rc9Commit: RC9_REF } : {}), rc10Commit: RC10_REF, rc11Commit: RC11_REF, rc12Commit: RC12_REF, rc13Commit: RC13_REF, rc14Commit: RC14_REF, adminClientCommit: ADMIN_CLIENT_REF } : {}),
    ...(REF === DEPLOY_REF ? { webRefinementsCommit: WEB_REFINEMENTS_REF, appPortalCommit: STANDALONE_APP_PORTAL_REF, pageReliabilityCommit: PAGE_RELIABILITY_REF, pagePublishCommit: PAGE_PUBLISH_REF, customHtmlCommit: CUSTOM_HTML_REF, supportWorkspaceCommit: SUPPORT_WORKSPACE_REF } : {}),
    builtAt: new Date().toISOString() }, null, 2) + '\n',
);

const n = fs.readdirSync(DIST, { recursive: true }).filter((f) => fs.statSync(path.join(DIST, f)).isFile()).length;
process.stdout.write(`\ndist/: ${n} files (source ${head})\n`);
process.stdout.write('now run: node verify-dist.js\n');
