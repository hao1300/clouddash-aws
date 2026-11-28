// @vitest-environment node

import { describe, expect, it, vi } from 'vitest';
import { submitAppleVersion } from './submit-apple-store.mjs';

const context = {
    platform: 'IOS', version: '1.2.3', buildNumber: '22.1', releaseNotes: 'Improved the resource browser.',
};
const app = '/apps/6837349494';
const versionPath = '/appStoreVersions/version-id';
const build = { id: 'build-id', attributes: { version: context.buildNumber, processingState: 'VALID' } };
const submission = { id: 'submission-id', attributes: { state: 'WAITING_FOR_REVIEW' } };

function fixture(responses) {
    const requests = [];
    const request = async (url, method = 'GET', body) => {
        const { pathname, searchParams } = new URL(url, 'https://test.invalid');
        requests.push({ method, pathname, searchParams, body });
        const key = method + ' ' + pathname;
        if (!Object.hasOwn(responses, key)) throw new Error('Unexpected request: ' + key);
        const response = responses[key];
        return { data: typeof response === 'function' ? response(searchParams) : response };
    };
    return { request, requests, upload: vi.fn(), wait: vi.fn() };
}

describe('submitAppleVersion', () => {
    it.each(['IOS', 'MAC_OS'])('builds a review submission for the exact %s version and build', async platform => {
        const getBuild = vi.fn()
            .mockReturnValueOnce([])
            .mockReturnValueOnce([{ ...build, attributes: { ...build.attributes, processingState: 'PROCESSING' } }])
            .mockReturnValueOnce([build]);
        const test = fixture({
            ['GET ' + app + '/appStoreVersions']: query => query.has('filter[versionString]') ? [] : [{ id: 'previous' }],
            'GET /builds': getBuild,
            ['GET ' + app + '/buildUploads']: [],
            'POST /appStoreVersions': { id: 'version-id' },
            ['GET ' + versionPath + '/appStoreVersionLocalizations']: [
                { id: 'localization-id', type: 'appStoreVersionLocalizations', attributes: { locale: 'en-US' } },
            ],
            'PATCH /appStoreVersionLocalizations/localization-id': {},
            ['GET ' + app + '/reviewSubmissions']: [],
            'POST /reviewSubmissions': { id: 'submission-id' },
            'POST /reviewSubmissionItems': {},
            'PATCH /reviewSubmissions/submission-id': submission,
        });

        await expect(submitAppleVersion({ ...test, ...context, platform })).resolves.toBe('WAITING_FOR_REVIEW');
        expect(test.upload).toHaveBeenCalledOnce();
        expect(test.wait).toHaveBeenCalledTimes(2);
        for (const [query] of getBuild.mock.calls) {
            expect(query.get('filter[preReleaseVersion.platform]')).toBe(platform);
            expect(query.get('filter[preReleaseVersion.version]')).toBe(context.version);
            expect(query.get('filter[version]')).toBe(context.buildNumber);
        }
        expect(test.requests.filter(request => request.method !== 'GET').map(request => request.body.data)).toMatchObject([
            {
                type: 'appStoreVersions',
                attributes: { platform, versionString: context.version, releaseType: 'AFTER_APPROVAL' },
                relationships: { build: { data: { id: build.id } } },
            },
            { type: 'appStoreVersionLocalizations', attributes: { whatsNew: context.releaseNotes } },
            { type: 'reviewSubmissions', attributes: { platform } },
            { relationships: { appStoreVersion: { data: { id: 'version-id' } }, reviewSubmission: { data: { id: submission.id } } } },
            { type: 'reviewSubmissions', attributes: { submitted: true } },
        ]);
    });

    it('resumes an upload and review draft without duplicating either', async () => {
        const test = fixture({
            ['GET ' + app + '/appStoreVersions']: query => query.has('filter[versionString]') ? [{
                id: 'version-id',
                attributes: { appVersionState: 'READY_FOR_REVIEW', releaseType: 'AFTER_APPROVAL' },
                relationships: { build: { data: { id: build.id } } },
            }] : [],
            'GET /builds': vi.fn().mockReturnValueOnce([]).mockReturnValueOnce([build]),
            ['GET ' + app + '/buildUploads']: [{ id: 'upload-id' }],
            ['GET ' + app + '/reviewSubmissions']: [{ id: submission.id }],
            'GET /reviewSubmissions/submission-id/items': [{
                relationships: { appStoreVersion: { data: { id: 'version-id' } } },
            }],
            'PATCH /reviewSubmissions/submission-id': submission,
        });

        await expect(submitAppleVersion({ ...test, ...context })).resolves.toBe('WAITING_FOR_REVIEW');
        expect(test.upload).not.toHaveBeenCalled();
        expect(test.requests.filter(request => request.method !== 'GET')).toHaveLength(1);
    });

    it('updates an existing draft to select the new build and release after approval', async () => {
        const test = fixture({
            ['GET ' + app + '/appStoreVersions']: query => query.has('filter[versionString]') ? [{
                id: 'version-id',
                attributes: { appVersionState: 'PREPARE_FOR_SUBMISSION', releaseType: 'MANUAL' },
                relationships: { build: { data: null } },
            }] : [],
            'GET /builds': [build],
            ['PATCH ' + versionPath]: {},
            ['PATCH ' + versionPath + '/relationships/build']: {},
            ['GET ' + app + '/reviewSubmissions']: [{ id: submission.id }],
            'GET /reviewSubmissions/submission-id/items': [],
            'POST /reviewSubmissionItems': {},
            'PATCH /reviewSubmissions/submission-id': submission,
        });

        await expect(submitAppleVersion({ ...test, ...context })).resolves.toBe('WAITING_FOR_REVIEW');
        expect(test.upload).not.toHaveBeenCalled();
        expect(test.requests.filter(request => request.method !== 'GET').slice(0, 2)).toMatchObject([
            { pathname: versionPath, body: { data: { attributes: { releaseType: 'AFTER_APPROVAL' } } } },
            { pathname: versionPath + '/relationships/build', body: { data: { type: 'builds', id: build.id } } },
        ]);
    });

    it.each([context.buildNumber, '99.1'])('checks an in-review build %s before reporting success', async existingBuild => {
        const test = fixture({
            ['GET ' + app + '/appStoreVersions']: [{
                id: 'version-id', attributes: { appVersionState: 'IN_REVIEW', releaseType: 'AFTER_APPROVAL' },
            }],
            ['GET ' + versionPath + '/build']: { attributes: { version: existingBuild } },
        });

        const result = expect(submitAppleVersion({ ...test, ...context }));
        if (existingBuild === context.buildNumber) {
            await result.resolves.toBe('IN_REVIEW');
        } else {
            await result.rejects.toThrow('with a different build');
        }
        expect(test.upload).not.toHaveBeenCalled();
        expect(test.requests.every(request => request.method === 'GET')).toBe(true);
    });
});
