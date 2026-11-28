import { spawnSync } from 'node:child_process';
import { createPrivateKey, sign } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const appId = '6837349494';
const api = 'https://api.appstoreconnect.apple.com/v1';
const submittedStates = new Set([
    'WAITING_FOR_REVIEW', 'IN_REVIEW', 'ACCEPTED', 'PENDING_APPLE_RELEASE',
    'PROCESSING_FOR_DISTRIBUTION', 'READY_FOR_DISTRIBUTION',
]);
const editableStates = new Set([
    'PREPARE_FOR_SUBMISSION', 'READY_FOR_REVIEW', 'DEVELOPER_REJECTED',
    'INVALID_BINARY', 'METADATA_REJECTED', 'REJECTED',
]);

function link(type, id) {
    return { data: { type, id } };
}

export async function submitAppleVersion({ request, upload, wait = sleep, platform, version, buildNumber, releaseNotes }) {
    const versionQuery = new URLSearchParams({
        'filter[platform]': platform, 'filter[versionString]': version, include: 'build',
    });
    const versionsPath = `/apps/${appId}/appStoreVersions`;
    const { data: [existingVersion] } = await request(`${versionsPath}?${versionQuery}`);
    const state = existingVersion?.attributes.appVersionState;

    if (submittedStates.has(state)) {
        const { data: build } = await request(`/appStoreVersions/${existingVersion.id}/build`);
        if (build.attributes.version !== buildNumber) {
            throw new Error(`${platform} ${version} is ${state} with a different build (${build.attributes.version}).`);
        }
        if (state !== 'READY_FOR_DISTRIBUTION' && existingVersion.attributes.releaseType !== 'AFTER_APPROVAL') {
            throw new Error(`${platform} ${version} is ${state} with a different release option.`);
        }
        return state;
    }
    if (existingVersion && !editableStates.has(state)) {
        throw new Error(`${platform} ${version} is ${state}. Check this version in App Store Connect.`);
    }

    const buildQuery = new URLSearchParams({
        'filter[app]': appId,
        'filter[preReleaseVersion.platform]': platform,
        'filter[preReleaseVersion.version]': version,
        'filter[version]': buildNumber,
    });
    const getBuild = async () => (await request(`/builds?${buildQuery}`)).data[0];
    let build = await getBuild();
    if (!build) {
        const query = new URLSearchParams({
            'filter[platform]': platform,
            'filter[cfBundleShortVersionString]': version,
            'filter[cfBundleVersion]': buildNumber,
            'filter[state]': 'PROCESSING,COMPLETE',
        });
        const { data: uploads } = await request(`/apps/${appId}/buildUploads?${query}`);
        if (uploads.length === 0) upload();
    }

    const deadline = Date.now() + 35 * 60 * 1000;
    console.log(`Waiting for App Store Connect to process ${platform} ${version} build ${buildNumber}.`);
    while (!build || build.attributes.processingState === 'PROCESSING') {
        if (Date.now() >= deadline) {
            throw new Error(`Apple is still processing build ${buildNumber}. Re-run this submission job to continue.`);
        }
        await wait(30_000);
        build = await getBuild();
    }
    if (build.attributes.processingState !== 'VALID' || build.attributes.expired) {
        throw new Error(`App Store Connect rejected or expired ${platform} build ${buildNumber}. Check the build in App Store Connect.`);
    }

    const buildLink = link('builds', build.id);
    let versionId = existingVersion?.id;
    if (existingVersion) {
        const versionPath = `/appStoreVersions/${versionId}`;
        if (existingVersion.attributes.releaseType !== 'AFTER_APPROVAL') {
            await request(versionPath, 'PATCH', {
                data: { type: 'appStoreVersions', id: versionId, attributes: { releaseType: 'AFTER_APPROVAL' } },
            });
        }
        const selectedBuild = existingVersion.relationships?.build?.data;
        if (selectedBuild?.id !== build.id) {
            await request(`${versionPath}/relationships/build`, 'PATCH', buildLink);
        }
    } else {
        const { data: draft } = await request('/appStoreVersions', 'POST', {
            data: {
                type: 'appStoreVersions',
                attributes: { platform, versionString: version, releaseType: 'AFTER_APPROVAL' },
                relationships: { app: link('apps', appId), build: buildLink },
            },
        });
        versionId = draft.id;
    }

    const updateQuery = new URLSearchParams({ 'filter[platform]': platform, 'filter[appVersionState]': 'READY_FOR_DISTRIBUTION', limit: '1' });
    const { data: releasedVersions } = await request(`${versionsPath}?${updateQuery}`);
    if (releasedVersions.length > 0) {
        const { data: localizations } = await request(`/appStoreVersions/${versionId}/appStoreVersionLocalizations?limit=200`);
        for (const { id, type, attributes } of localizations) {
            const notes = attributes.locale === 'en-US' && releaseNotes
                ? releaseNotes
                : attributes.whatsNew?.trim() || `CloudDash for AWS version ${version}.`;
            if (attributes.whatsNew !== notes) {
                await request(`/appStoreVersionLocalizations/${id}`, 'PATCH', {
                    data: { type, id, attributes: { whatsNew: notes } },
                });
            }
        }
    }

    const reviewQuery = new URLSearchParams({ 'filter[platform]': platform, 'filter[state]': 'READY_FOR_REVIEW', limit: '200' });
    const { data: drafts } = await request(`/apps/${appId}/reviewSubmissions?${reviewQuery}`);
    let submissionId;
    let emptyDraftId;
    for (const draft of drafts) {
        const { data: items } = await request(`/reviewSubmissions/${draft.id}/items?limit=200`);
        if (items.length === 0) emptyDraftId ??= draft.id;
        if (!items.some(item => item.relationships?.appStoreVersion?.data?.id === versionId)) continue;
        if (items.length !== 1) throw new Error(`Review submission ${draft.id} also contains other items. Review and submit it in App Store Connect.`);
        submissionId = draft.id;
        break;
    }
    if (!submissionId) {
        submissionId = emptyDraftId;
        if (!submissionId) {
            const { data: draft } = await request('/reviewSubmissions', 'POST', {
                data: { type: 'reviewSubmissions', attributes: { platform }, relationships: { app: link('apps', appId) } },
            });
            submissionId = draft.id;
        }
        await request('/reviewSubmissionItems', 'POST', {
            data: {
                type: 'reviewSubmissionItems',
                relationships: {
                    reviewSubmission: link('reviewSubmissions', submissionId),
                    appStoreVersion: link('appStoreVersions', versionId),
                },
            },
        });
    }

    const { data: submission } = await request(`/reviewSubmissions/${submissionId}`, 'PATCH', {
        data: { type: 'reviewSubmissions', id: submissionId, attributes: { submitted: true } },
    });
    if (!['WAITING_FOR_REVIEW', 'IN_REVIEW', 'COMPLETING', 'COMPLETE'].includes(submission.attributes.state)) {
        throw new Error(`App Review submission ${submissionId} returned ${submission.attributes.state}. Check it in App Store Connect.`);
    }
    return submission.attributes.state;
}

async function main() {
    const {
        STORE_PLATFORM: platform, STORE_VERSION: version, STORE_BUILD: buildNumber,
        STORE_RELEASE_NOTES: releaseNotes = '', APP_STORE_CONNECT_ISSUER_ID: issuerId,
        APP_STORE_CONNECT_KEY_ID: keyId, APP_STORE_CONNECT_PRIVATE_KEY: privateKey,
    } = process.env;
    const packageFile = process.argv[2];
    if (!issuerId || !keyId || !/^[A-Z0-9]+$/.test(keyId) || !privateKey) {
        throw new Error('Configure the App Store Connect team API key, key ID, and issuer ID in this platform’s GitHub environment.');
    }
    if (!['IOS', 'MAC_OS'].includes(platform) || !/^\d+(\.\d+){1,2}$/.test(version) || !/^\d+\.\d+$/.test(buildNumber) || !packageFile) {
        throw new Error('Set the Apple platform, marketing version, build number, and signed package path.');
    }

    const key = createPrivateKey(privateKey);
    async function request(path, method = 'GET', body) {
        const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
        const issuedAt = Math.floor(Date.now() / 1000);
        const claims = encode({ iss: issuerId, aud: 'appstoreconnect-v1', iat: issuedAt, exp: issuedAt + 300 });
        const payload = `${encode({ alg: 'ES256', kid: keyId, typ: 'JWT' })}.${claims}`;
        const signature = sign('sha256', Buffer.from(payload), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
        const response = await fetch(api + path, {
            method,
            headers: { Authorization: `Bearer ${payload}.${signature}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(30_000),
        });
        if (response.status === 204) return;
        if (!response.ok) {
            const result = await response.json().catch(() => null);
            const details = result?.errors?.map(error => `${error.title}: ${error.detail ?? ''}`).join('; ');
            throw new Error(`App Store Connect ${method} ${path} returned ${response.status}. ${details ?? ''}`);
        }
        return response.json();
    }

    function upload() {
        const temp = mkdtempSync(join(tmpdir(), 'clouddash-apple-upload-'));
        try {
            const keyDir = join(temp, 'private_keys');
            mkdirSync(keyDir, { mode: 0o700 });
            writeFileSync(join(keyDir, `AuthKey_${keyId}.p8`), privateKey, { mode: 0o600 });
            const { APP_STORE_CONNECT_PRIVATE_KEY: _privateKey, ...env } = process.env;
            const result = spawnSync('xcrun', [
                'altool', '--upload-app', '--type', platform === 'IOS' ? 'ios' : 'macos',
                '--file', resolve(packageFile), '--apiKey', keyId, '--apiIssuer', issuerId,
            ], { stdio: 'inherit', cwd: temp, env: { ...env, API_PRIVATE_KEYS_DIR: keyDir } });
            if (result.error) throw result.error;
            if (result.status !== 0) throw new Error(`App Store Connect upload failed (${result.status ?? result.signal}).`);
        } finally {
            rmSync(temp, { recursive: true, force: true });
        }
    }

    const state = await submitAppleVersion({ request, upload, platform, version, buildNumber, releaseNotes: releaseNotes.trim() });
    console.log(`${platform} ${version} build ${buildNumber} App Store status: ${state}.`);
}

if (import.meta.main) {
    main().catch(error => {
        console.error(error.message);
        process.exitCode = 1;
    });
}
