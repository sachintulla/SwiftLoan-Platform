'use client';
// The list plumbing the four tabs share: search + status + page state, the request, and the bar / states / paging.
import React, { useState } from 'react';
import useSWR from 'swr';
import { swrFetcher } from '@/lib/api';
import { Pagination, TableSkeleton } from '@/components/ui';
import { ListEmpty, ListError } from '@/components/ListActions';
import { useDebounced } from '@/lib/hooks';
import { buildListQuery } from '@/lib/lists';

export function useCardList<T>(path: string, firstStatus = '') {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState(firstStatus);
  const [page, setPage] = useState(1);
  const debounced = useDebounced(search.trim(), 350);
  const { data, error, isLoading, mutate } = useSWR(
    `/api/admin/card/${path}?${buildListQuery({ search: debounced, status, page, pageSize: 25 })}`, swrFetcher, { keepPreviousData: true },
  );
  const rows = (Array.isArray(data?.data) ? data?.data : []) as T[];
  return {
    rows, error, mutate, pagination: data?.pagination,
    loading: isLoading && !data,
    search, status, page,
    setSearch: (v: string) => { setSearch(v); setPage(1); },
    setStatus: (v: string) => { setStatus(v); setPage(1); },
    setPage,
    filtered: Boolean(search.trim() || status !== firstStatus),
    reset: () => { setSearch(''); setStatus(firstStatus); setPage(1); },
  };
}
export type CardList<T> = ReturnType<typeof useCardList<T>>;

export function ListBar<T>({ list, options, right }: { list: CardList<T>; options: { value: string; label: string }[]; right?: React.ReactNode }) {
  return (
    <div className="cr-bar">
      <input type="search" className="input cr-search" value={list.search} placeholder="Search name or mobile number" aria-label="Search name or mobile number"
        onChange={(e) => list.setSearch(e.target.value)} />
      <select className="input cr-status" value={list.status} aria-label="Filter by status" onChange={(e) => list.setStatus(e.target.value)}>
        {options.map((o) => <option key={o.value || 'all'} value={o.value}>{o.label}</option>)}
      </select>
      {list.filtered ? <button type="button" className="adm-link-btn" onClick={list.reset}>Clear</button> : null}
      {right ? <div className="cr-bar-right">{right}</div> : null}
    </div>
  );
}

/** Loading, error, empty or the table, then the page buttons. */
export function ListBody<T>({ list, what, noneBody, cols, children }: { list: CardList<T>; what: string; noneBody?: string; cols: number; children: React.ReactNode }) {
  const pg = list.pagination;
  return (
    <>
      {list.error ? (
        <ListError what={what} error={list.error} onRetry={() => list.mutate()} />
      ) : list.loading ? (
        <div aria-busy="true" style={{ marginTop: 12 }}><TableSkeleton rows={8} cols={cols} /></div>
      ) : list.rows.length === 0 ? (
        <ListEmpty filtered={list.filtered} filteredText={`No ${what} match these filters.`} noneTitle={`No ${what} yet.`} noneBody={noneBody} onClear={list.reset} />
      ) : (
        <div className="table-wrap">{children}</div>
      )}
      {pg && !list.error ? (
        <>
          <Pagination page={pg.page} totalPages={pg.totalPages} onPage={list.setPage} />
          {list.rows.length > 0 ? <p className="cr-total">{pg.total.toLocaleString('en-IN')} in all</p> : null}
        </>
      ) : null}
    </>
  );
}
