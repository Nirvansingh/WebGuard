declare namespace chrome {
  namespace runtime {
    function getURL(path: string): string;
    const onMessage: {
      addListener(
        callback: (
          message: Record<string, unknown>,
          sender: { tab?: { id?: number; windowId?: number; url?: string } },
          sendResponse: (response?: unknown) => void,
        ) => boolean | void,
      ): void;
    };
    function sendMessage(message: Record<string, unknown>, callback?: (response: any) => void): Promise<any>;
  }

  namespace storage {
    interface StorageArea {
      get(keys: string | string[]): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
      remove(keys: string | string[]): Promise<void>;
    }
    const local: StorageArea;
    const session: StorageArea;
  }

  namespace tabs {
    interface Tab {
      id?: number;
      windowId?: number;
      url?: string;
    }
    function query(queryInfo: { active?: boolean; currentWindow?: boolean }): Promise<Tab[]>;
    function update(tabId: number, updateProperties: { url?: string }): Promise<Tab>;
    function captureVisibleTab(
      windowId: number | undefined,
      options: { format: 'jpeg' | 'png'; quality?: number },
    ): Promise<string>;
  }

  namespace windows {
    function create(createData: {
      url: string;
      type?: 'normal' | 'popup';
      width?: number;
      height?: number;
    }): Promise<unknown>;
  }

  namespace action {
    function setBadgeText(details: { tabId?: number; text: string }): Promise<void>;
    function setBadgeBackgroundColor(details: { tabId?: number; color: string }): Promise<void>;
  }

  namespace webNavigation {
    const onBeforeNavigate: {
      addListener(
        callback: (details: { tabId: number; url: string; frameId: number }) => void | Promise<void>,
      ): void;
    };
  }

  namespace downloads {
    interface DownloadItem {
      id: number;
      url: string;
      finalUrl?: string;
      filename?: string;
      mime?: string;
    }
    const onCreated: {
      addListener(callback: (item: DownloadItem) => void | Promise<void>): void;
    };
    function pause(downloadId: number): Promise<void>;
    function resume(downloadId: number): Promise<void>;
    function cancel(downloadId: number): Promise<void>;
    function erase(query: { id: number }): Promise<number[]>;
  }

  namespace cookies {
    interface Cookie {
      name: string;
      domain: string;
      httpOnly: boolean;
      secure: boolean;
      sameSite: 'no_restriction' | 'lax' | 'strict' | 'unspecified';
    }
    function getAll(details: { url: string }): Promise<Cookie[]>;
  }
}
