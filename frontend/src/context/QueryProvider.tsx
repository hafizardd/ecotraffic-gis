"use client";

import type { ReactNode } from "react";
import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister";
import {
  defaultShouldDehydrateQuery,
  QueryClient,
  type Query,
} from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { del, get, set } from "idb-keyval";

const MAX_AGE_MS = 24 * 60 * 60_000;

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        // Entries dropped from memory are dropped from storage too.
        gcTime: MAX_AGE_MS,
        retry: 1,
        refetchOnWindowFocus: false,
      },
    },
  });
}

let browserQueryClient: QueryClient | undefined;

function getQueryClient() {
  if (typeof window === "undefined") {
    return createQueryClient();
  }
  browserQueryClient ??= createQueryClient();
  return browserQueryClient;
}

function shouldSaveQuery(query: Query): boolean {
  return (
    defaultShouldDehydrateQuery(query) &&
    // Restoring an infinite list refetches every loaded page one by one.
    query.queryKey[0] !== "emission-history" &&
    // Each save renews the age of the whole cache, so check every entry's own.
    Date.now() - query.state.dataUpdatedAt < MAX_AGE_MS
  );
}

const persistOptions = {
  persister: createAsyncStoragePersister({
    key: "ecotraffic.query-cache",
    storage: {
      getItem: (key) => get<string>(key),
      setItem: (key, value: string) => set(key, value),
      removeItem: (key) => del(key),
    },
  }),
  maxAge: MAX_AGE_MS,
  // A new build may expect another data shape, so it starts from an empty cache.
  buster: process.env.NEXT_PUBLIC_BUILD_ID,
  dehydrateOptions: {
    shouldDehydrateQuery: shouldSaveQuery,
    // A paused delete must not come back after a refresh.
    shouldDehydrateMutation: () => false,
  },
};

export function QueryProvider({ children }: { children: ReactNode }) {
  const client = getQueryClient();
  return (
    <PersistQueryClientProvider client={client} persistOptions={persistOptions}>
      {children}
    </PersistQueryClientProvider>
  );
}
