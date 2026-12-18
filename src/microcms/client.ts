import { createClient, type MicroCMSQueries } from 'microcms-js-sdk';

export interface ListContentsParams {
  q?: string;
  filters?: string;
  orders?: string;
  fields?: string;
  limit?: number;
  offset?: number;
  richEditorFormat?: 'html' | 'object';
}

export interface GetContentParams {
  draftKey?: string;
  fields?: string;
  depth?: 1 | 2 | 3;
  richEditorFormat?: 'html' | 'object';
}

export interface ListContentMetaParams {
  limit?: number;
  offset?: number;
}

export interface WriteOptions {
  status: 'draft' | 'publish';
}

export class MicroCmsClient {
  private readonly serviceDomain: string;
  private readonly apiKey: string;
  private readonly sdk: ReturnType<typeof createClient>;

  constructor(serviceDomain: string, apiKey: string) {
    this.serviceDomain = serviceDomain;
    this.apiKey = apiKey;
    this.sdk = createClient({ serviceDomain, apiKey });
  }

  dashboardUrl(endpoint: string, contentId: string): string {
    return `https://${this.serviceDomain}.microcms.io/apis/${encodeURIComponent(endpoint)}/${encodeURIComponent(contentId)}`;
  }

  /**
   * Management API helper (microcms-js-sdk covers Content API only).
   */
  private async managementGet<T>(path: string): Promise<T> {
    const url = `https://${this.serviceDomain}.microcms-management.io/api/v1${path}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: { 'X-MICROCMS-API-KEY': this.apiKey },
    });
    if (!res.ok) {
      const detail = await res.text();
      throw new Error(
        `microCMS Management API error (${res.status}): ${detail || res.statusText}`,
      );
    }
    return (await res.json()) as T;
  }

  async getApiSchema(endpoint: string): Promise<unknown> {
    return this.managementGet<unknown>(`/apis/${encodeURIComponent(endpoint)}`);
  }

  async listContentStatuses(
    endpoint: string,
    params: ListContentMetaParams = {},
  ): Promise<unknown> {
    const qs = new URLSearchParams();
    qs.set('limit', String(Math.min(Math.max(params.limit ?? 20, 1), 100)));
    if (params.offset !== undefined)
      qs.set('offset', String(Math.max(params.offset, 0)));
    return this.managementGet<unknown>(
      `/contents/${encodeURIComponent(endpoint)}?${qs.toString()}`,
    );
  }

  async listContents(
    endpoint: string,
    params: ListContentsParams = {},
  ): Promise<unknown> {
    const queries: MicroCMSQueries = {
      limit: Math.min(Math.max(params.limit ?? 10, 1), 50),
      ...(params.offset !== undefined
        ? { offset: Math.max(params.offset, 0) }
        : {}),
      ...(params.q ? { q: params.q } : {}),
      ...(params.filters ? { filters: params.filters } : {}),
      ...(params.orders ? { orders: params.orders } : {}),
      ...(params.fields ? { fields: params.fields } : {}),
      ...(params.richEditorFormat
        ? { richEditorFormat: params.richEditorFormat }
        : {}),
    };
    return this.sdk.getList<Record<string, unknown>>({ endpoint, queries });
  }

  async getContent(
    endpoint: string,
    contentId: string,
    params: GetContentParams = {},
  ): Promise<unknown> {
    const queries: MicroCMSQueries = {
      ...(params.draftKey ? { draftKey: params.draftKey } : {}),
      ...(params.fields ? { fields: params.fields } : {}),
      ...(params.depth !== undefined ? { depth: params.depth } : {}),
      ...(params.richEditorFormat
        ? { richEditorFormat: params.richEditorFormat }
        : {}),
    };
    return this.sdk.getListDetail<Record<string, unknown>>({
      endpoint,
      contentId,
      queries,
    });
  }

  async createContent(
    endpoint: string,
    content: Record<string, unknown>,
    options: WriteOptions = { status: 'draft' },
  ): Promise<{ id: string }> {
    return this.sdk.create({
      endpoint,
      content,
      isDraft: options.status === 'draft',
    });
  }

  async updateContent(
    endpoint: string,
    contentId: string,
    content: Record<string, unknown>,
    options: WriteOptions = { status: 'draft' },
  ): Promise<{ id: string }> {
    // microcms-js-sdk update() sends PATCH, preserving unspecified fields.
    return this.sdk.update({
      endpoint,
      contentId,
      content,
      isDraft: options.status === 'draft',
    });
  }
}
