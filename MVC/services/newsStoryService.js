'use strict';

const newsRepository = require('../repositories/newsRepository');
const { buildNewsScope } = require('./security/dataScopeBuilder');
const { ensureRootRelativeWebPath, normalizeNewsHtmlAssetUrls } = require('../utils/newsHtmlAssetUrls');

// Like the editor's datetime-local input, date-only records use the server's local date.
function localPublicationDate(value) {
    return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value + 'T00:00' : value;
}

function normalizeNewsItem(item = {}, { includeBody = true } = {}) {
    const source = item && typeof item === 'object' ? item : {};
    const meta = source.meta && typeof source.meta === 'object' ? source.meta : {};
    const content = source.content && typeof source.content === 'object' ? source.content : {};
    const audit = source.audit && typeof source.audit === 'object' ? source.audit : {};
    const author = meta.author && typeof meta.author === 'object' ? meta.author : {};
    const publishDate = meta.publishDate || audit.createDateTime || audit.createDate || source.createdAt || '';
    const title = String(meta.title || source.title || source.name || 'Untitled News').trim() || 'Untitled News';
    const rawVisibility = String(source.visibility || '').trim().toLowerCase();
    const rawStatus = String(source.status || '').trim().toLowerCase();
    const id = source.id || (source._id && typeof source._id.toString === 'function' ? source._id.toString() : source._id) || '';

    return {
        ...source,
        id,
        visibility: ['public', 'users', 'org'].includes(rawVisibility) ? rawVisibility : 'public',
        status: ['published', 'draft', 'archived'].includes(rawStatus)
            ? rawStatus
            : (source.active === false ? 'archived' : 'draft'),
        meta: {
            ...meta,
            title,
            slug: meta.slug || source.slug || '',
            category: meta.category || source.category || 'General',
            tags: Array.isArray(meta.tags)
                ? meta.tags
                : String(source.tags || '').split(',').map((tag) => tag.trim()).filter(Boolean),
            author: {
                ...author,
                displayName: author.displayName || source.authorName || 'System'
            },
            publishDate: localPublicationDate(publishDate)
        },
        content: {
            ...content,
            featuredImage: ensureRootRelativeWebPath(content.featuredImage || source.featuredImage || ''),
            summary: content.summary || source.summary || '',
            body: includeBody ? normalizeNewsHtmlAssetUrls(content.body || source.body || source.htmlContent || '') : ''
        }
    };
}

// Keep article bodies, recipient information and visit logs out of list views.
function toStory(item) {
    const { id, meta, content } = normalizeNewsItem(item, { includeBody: false });
    const authorName = String(meta.author.displayName).trim();
    const date = new Date(meta.publishDate);
    const format = options => Number.isFinite(date.getTime())
        ? date.toLocaleDateString('en-CA', options)
        : 'Date unavailable';
    return {
        hrefToken: encodeURIComponent(String(meta.slug || id || '').trim()),
        title: meta.title,
        category: String(meta.category).trim(),
        summary: String(content.summary || '').trim(),
        image: content.featuredImage,
        authorName,
        authorInitial: (authorName.charAt(0) || 'E').toUpperCase(),
        dateLabel: format({ month: 'short', day: 'numeric', year: 'numeric' }),
        longDateLabel: format({ weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }),
        tags: meta.tags.map(tag => String(tag || '').trim()).filter(Boolean)
    };
}

async function latestForHome(user, count) {
    // Always query as a reader. Management access must never put drafts on the homepage.
    const scope = { ...buildNewsScope(user), canViewAll: false };
    const now = Date.now();
    const stories = [];
    // Continue past undated legacy rows and scheduled stories without loading the whole archive.
    const limit = Math.max(count, 12);
    for (let page = 1; stories.length < count; page++) {
        const rows = await newsRepository.list({
            scope,
            query: { sort: 'meta.publishDate,id', order: 'desc', page, limit }
        });
        for (const row of rows) {
            const published = Date.parse(localPublicationDate(row.meta?.publishDate));
            if (!Number.isFinite(published) || published > now || row.active === false) continue;
            const story = toStory(row);
            if (story.hrefToken) stories.push(story);
            if (stories.length === count) break;
        }
        if (rows.length < limit) break;
    }
    return stories;
}

module.exports = { normalizeNewsItem, toStory, latestForHome };
