"use client";

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useCallback,
} from "react";
import { config } from "@/lib/config";

// ─── Types ──────────────────────────────────────────────────────────────────

type WSState = "connecting" | "open" | "closing" | "closed" | "error";

interface WSMessage {
  type: string;
  channel?: string;
  data?: unknown;
  payload?: unknown;
  ts?: number;
}

type Handler = (data: unknown) => void;

interface WSContextValue {
  state: WSState;
  send: (data: string | object) => void;
  /** Subscribe to all messages (legacy) */
  subscribe: (handler: (msg: WSMessage) => void) => () => void;
  /** Subscribe to a specific channel (sends subscribe/unsubscribe to backend) */
  subscribeChannel: (channel: string, handler: Handler) => () => void;
  reconnect: () => void;
}

const WSContext = createContext<WSContextValue | null>(null);

const RECONNECT_BASE_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;
const SUPPORTED_CHANNELS = ["dashboard", "workers", "queues", "notifications", "learning", "events"] as const;

// ─── Provider ───────────────────────────────────────────────────────────────

export function WSProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<WSState>("connecting");
  const wsRef = useRef<WebSocket | null>(null);
  const handlersRef = useRef<Set<(msg: WSMessage) => void>>(new Set());
  const channelHandlersRef = useRef<Map<string, Set<Handler>>>(new Map());
  const activeChannelsRef = useRef<Set<string>>(new Set());
  const reconnectAttemptsRef = useRef(0);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  const connect = useCallback(() => {
    if (!config.features.websocket) {
      setState("closed");
      return;
    }
    if (typeof window === "undefined") return;

    try {
      const ws = new WebSocket(config.wsUrl);
      wsRef.current = ws;
      setState("connecting");

      ws.onopen = () => {
        if (!mountedRef.current) return;
        setState("open");
        reconnectAttemptsRef.current = 0;
        // Re-subscribe to channels after reconnect
        for (const ch of activeChannelsRef.current) {
          ws.send(JSON.stringify({ type: "subscribe", channel: ch }));
        }
      };

      ws.onmessage = (event) => {
        if (!mountedRef.current) return;
        try {
          const msg: WSMessage = JSON.parse(event.data);
          // Ignore pong/connection ack
          if (msg.type === "pong" || msg.type === "connected" || msg.type === "subscribed" || msg.type === "unsubscribed") return;

          // Channel-specific dispatch
          if (msg.channel && channelHandlersRef.current.has(msg.channel)) {
            const channelData = msg.data ?? msg.payload ?? msg;
            for (const handler of channelHandlersRef.current.get(msg.channel)!) {
              try { handler(channelData); } catch (err) { console.error(`[ws] channel handler error (${msg.channel}):`, err); }
            }
          }

          // Legacy broadcast dispatch (for queue-change etc)
          const legacyPayload = msg.data ?? msg.payload ?? msg;
          for (const handler of handlersRef.current) {
            try { handler({ ...msg, payload: legacyPayload }); } catch (err) { console.error("[ws] handler error:", err); }
          }
        } catch (err) {
          console.warn("[ws] failed to parse message:", err);
        }
      };

      ws.onerror = () => {
        if (!mountedRef.current) return;
        setState("error");
      };

      ws.onclose = () => {
        if (!mountedRef.current) return;
        setState("closed");
        wsRef.current = null;
        const delay = Math.min(
          RECONNECT_BASE_MS * 2 ** reconnectAttemptsRef.current,
          RECONNECT_MAX_MS,
        );
        reconnectAttemptsRef.current += 1;
        reconnectTimerRef.current = setTimeout(connect, delay);
      };
    } catch (err) {
      console.error("[ws] failed to construct WebSocket:", err);
      setState("error");
    }
  }, []);

  const reconnect = useCallback(() => {
    if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
    reconnectTimerRef.current = null;
    if (wsRef.current) wsRef.current.close();
    reconnectAttemptsRef.current = 0;
    connect();
  }, [connect]);

  const send = useCallback((data: string | object) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(typeof data === "string" ? data : JSON.stringify(data));
    }
  }, []);

  const subscribe = useCallback(
    (handler: (msg: WSMessage) => void) => {
      handlersRef.current.add(handler);
      return () => { handlersRef.current.delete(handler); };
    },
    [],
  );

  const subscribeChannel = useCallback(
    (channel: string, handler: Handler) => {
      if (!SUPPORTED_CHANNELS.includes(channel as typeof SUPPORTED_CHANNELS[number])) {
        console.warn(`[ws] unknown channel: ${channel}`);
        return () => {};
      }

      // Add handler
      if (!channelHandlersRef.current.has(channel)) {
        channelHandlersRef.current.set(channel, new Set());
      }
      channelHandlersRef.current.get(channel)!.add(handler);

      // Send subscribe if new channel
      if (!activeChannelsRef.current.has(channel)) {
        activeChannelsRef.current.add(channel);
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: "subscribe", channel }));
        }
      }

      return () => {
        channelHandlersRef.current.get(channel)?.delete(handler);
        // If no more handlers for this channel, unsubscribe
        if (channelHandlersRef.current.get(channel)?.size === 0) {
          channelHandlersRef.current.delete(channel);
          activeChannelsRef.current.delete(channel);
          if (wsRef.current?.readyState === WebSocket.OPEN) {
            wsRef.current.send(JSON.stringify({ type: "unsubscribe", channel }));
          }
        }
      };
    },
    [],
  );

  useEffect(() => {
    mountedRef.current = true;
    connect();
    return () => {
      mountedRef.current = false;
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (wsRef.current) { wsRef.current.close(); wsRef.current = null; }
    };
  }, [connect]);

  return (
    <WSContext.Provider value={{ state, send, subscribe, subscribeChannel, reconnect }}>
      {children}
    </WSContext.Provider>
  );
}

// ─── Hooks ──────────────────────────────────────────────────────────────────

/** Access raw WS context */
export function useWS() {
  const ctx = useContext(WSContext);
  if (!ctx) throw new Error("useWS must be used within <WSProvider>");
  return ctx;
}

/**
 * Subscribe to a specific channel. Handler fires on every update for that channel.
 * Auto-subscribes/unsubscribes based on component lifecycle.
 *
 * @example
 * useWSChannel("queues", (data) => {
 *   console.log("Queue updated:", data);
 * });
 */
export function useWSChannel<T = unknown>(
  channel: string,
  handler: (data: T) => void,
) {
  const { subscribeChannel } = useWS();
  useEffect(() => {
    return subscribeChannel(channel, (data) => handler(data as T));
  }, [channel, handler, subscribeChannel]);
}

/**
 * Subscribe to legacy broadcast events (e.g. "queue-change").
 * These come from the old broadcast() calls, not channel-based.
 */
export function useWSEvent<T = unknown>(
  eventType: string,
  handler: (payload: T) => void,
) {
  const { subscribe } = useWS();
  useEffect(() => {
    return subscribe((msg) => {
      if (msg.type === eventType) handler(msg.payload as T);
    });
  }, [eventType, handler, subscribe]);
}

/**
 * Connection status badge helper.
 * Returns { label, color } for rendering.
 */
export function useWSStatus() {
  const { state } = useWS();
  return {
    state,
    label: state === "open" ? "Connected" : state === "connecting" ? "Connecting..." : state === "error" ? "Error" : "Disconnected",
    color: state === "open" ? "text-green-500" : state === "connecting" ? "text-yellow-500" : "text-destructive",
    ok: state === "open",
  };
}
