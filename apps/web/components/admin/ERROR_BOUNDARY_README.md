# React Error Boundary System

Sistem Error Boundary komprehensif untuk OpenClaw Agency OS frontend yang menangani error di berbagai level komponen.

## Features

- **Multiple Error Boundary Types**: Page, Component, dan Async error boundaries
- **Custom Fallback UI**: User-friendly error messages dengan retry functionality
- **Error Tracking**: Terintegrasi dengan console logging (ready untuk Sentry/LogRocket)
- **TypeScript Support**: Fully typed dengan proper error handling
- **Production Ready**: Development-only error details, production-safe fallbacks

## Components

### 1. ErrorBoundary (Base)
Class component dasar yang catch error di child components.

```tsx
import { ErrorBoundary } from "@/components/admin";

<ErrorBoundary
  fallback={({ error, reset }) => <CustomFallback error={error} onRetry={reset} />}
  onError={(error, errorInfo) => console.error(error)}
  context={{ component: "MyComponent", page: "dashboard" }}
>
  <MyComponent />
</ErrorBoundary>
```

### 2. PageErrorBoundary
Full-page error fallback untuk route-level errors.

```tsx
import { PageErrorBoundary } from "@/components/admin";

<PageErrorBoundary pageName="Dashboard">
  <DashboardPage />
</PageErrorBoundary>
```

**Features:**
- Large, centered error card
- "Coba Lagi" retry button
- "Dashboard" navigation link
- Error digest reference (Next.js)
- Development-only error details

### 3. ComponentErrorBoundary
Inline error fallback untuk component-level errors.

```tsx
import { ComponentErrorBoundary } from "@/components/admin";

<ComponentErrorBoundary 
  componentName="UserTable"
  compact={false}
>
  <UserTable data={users} />
</ComponentErrorBoundary>
```

**Features:**
- Compact or expanded mode
- Component name in error message
- Inline retry button
- Development-only error preview

### 4. AsyncErrorBoundary
Khusus untuk async operations dengan loading/error states.

```tsx
import { AsyncErrorBoundary } from "@/components/admin";

<AsyncErrorBoundary
  asyncFn={fetchData}
  componentName="DataLoader"
>
  <DataDisplay />
</AsyncErrorBoundary>
```

**Features:**
- Automatic async execution
- Error state with retry
- Loading state support
- Amber/warning color scheme

## Error Tracking Utility

### trackError()
Centralized error logging dengan context.

```tsx
import { trackError } from "@/components/admin";

trackError(error, errorInfo, {
  component: "UserTable",
  page: "clients",
  action: "fetch",
  userId: "123",
});
```

**Future Integration:**
```tsx
// Sentry
import * as Sentry from "@sentry/nextjs";
trackError(error, errorInfo, context);
Sentry.captureException(error, { extra: context });

// LogRocket
import LogRocket from "logrocket";
trackError(error, errorInfo, context);
LogRocket.captureException(error, { extra: context });
```

### useErrorHandler() Hook
Hook untuk error handling di functional components.

```tsx
import { useErrorHandler } from "@/components/admin";

function MyComponent() {
  const handleError = useErrorHandler();
  
  const doSomething = async () => {
    try {
      await riskyOperation();
    } catch (error) {
      handleError(error, { action: "riskyOperation" });
    }
  };
  
  return <button onClick={doSomething}>Do It</button>;
}
```

## Helper Components

### CollapsibleErrorDetails
Development-only expandable error details.

```tsx
import { CollapsibleErrorDetails } from "@/components/admin";

<CollapsibleErrorDetails error={error} errorInfo={errorInfo} />
```

**Note:** Only renders in development mode (`process.env.NODE_ENV !== "production"`).

## HOC (Higher-Order Component)

### withErrorBoundary()
Wrap any component dengan error boundary.

```tsx
import { withErrorBoundary } from "@/components/admin";

const SafeComponent = withErrorBoundary(RiskyComponent, {
  componentName: "RiskyComponent",
  fallback: <CustomFallback />,
});

<SafeComponent />
```

## Implementation Examples

### Dashboard Page dengan Multiple Error Boundaries

```tsx
import { PageErrorBoundary, ComponentErrorBoundary } from "@/components/admin";

export default function DashboardPage() {
  return (
    <PageErrorBoundary pageName="Dashboard">
      <div className="space-y-6">
        <ComponentErrorBoundary componentName="StatsCards">
          <StatsCards />
        </ComponentErrorBoundary>
        
        <div className="grid grid-cols-2 gap-4">
          <ComponentErrorBoundary componentName="UserTable">
            <UserTable />
          </ComponentErrorBoundary>
          
          <ComponentErrorBoundary componentName="ActivityFeed">
            <ActivityFeed />
          </ComponentErrorBoundary>
        </div>
        
        <ComponentErrorBoundary componentName="Charts" compact>
          <Charts />
        </ComponentErrorBoundary>
      </div>
    </PageErrorBoundary>
  );
}
```

### Admin Shell dengan Root Error Boundary

```tsx
import { PageErrorBoundary } from "@/components/admin";

export function AdminShell({ children }: { children: React.ReactNode }) {
  return (
    <PageErrorBoundary>
      <div className="flex h-screen">
        <Sidebar />
        <main>{children}</main>
      </div>
    </PageErrorBoundary>
  );
}
```

### Queue Tabs dengan Component Error Boundaries

```tsx
import { ComponentErrorBoundary } from "@/components/admin";

function QueueTabs() {
  const [active, setActive] = useState("brain");
  
  return (
    <div>
      {active === "brain" && (
        <ComponentErrorBoundary componentName="BrainTab">
          <BrainTab />
        </ComponentErrorBoundary>
      )}
      {active === "human" && (
        <ComponentErrorBoundary componentName="HumanTab">
          <HumanTab />
        </ComponentErrorBoundary>
      )}
      {active === "worker" && (
        <ComponentErrorBoundary componentName="WorkerTab">
          <WorkerTab />
        </ComponentErrorBoundary>
      )}
    </div>
  );
}
```

## Best Practices

### 1. Granular Error Boundaries
Wrap individual components, bukan entire sections.

```tsx
// Good
<ComponentErrorBoundary componentName="Table">
  <Table />
</ComponentErrorBoundary>
<ComponentErrorBoundary componentName="Chart">
  <Chart />
</ComponentErrorBoundary>

// Bad
<ComponentErrorBoundary componentName="PageSection">
  <Table />
  <Chart />
</ComponentErrorBoundary>
```

### 2. Provide Context
Always include context untuk debugging.

```tsx
<ErrorBoundary context={{ 
  component: "UserTable", 
  page: "clients",
  clientId: id 
}}>
  <UserTable />
</ErrorBoundary>
```

### 3. Custom Fallbacks
Use custom fallbacks untuk better UX.

```tsx
<ComponentErrorBoundary
  fallback={({ error, reset }) => (
    <div className="p-4 border border-amber-500/30 bg-amber-500/10 rounded">
      <p>Data gagal dimuat</p>
      <button onClick={reset}>Coba Lagi</button>
    </div>
  )}
>
  <DataTable />
</ComponentErrorBoundary>
```

### 4. Compact Mode
Gunakan `compact={true}` untuk inline components.

```tsx
<ComponentErrorBoundary componentName="Badge" compact>
  <StatusBadge />
</ComponentErrorBoundary>
```

### 5. Async Operations
Gunakan AsyncErrorBoundary untuk data fetching.

```tsx
<AsyncErrorBoundary asyncFn={fetchUsers} componentName="UsersLoader">
  <UsersList />
</AsyncErrorBoundary>
```

## File Structure

```
frontend-v2/
├── components/
│   └── admin/
│       ├── error-boundary.tsx          # Main error boundary components
│       ├── error-state.tsx             # Existing error state UI
│       └── index.tsx                   # Exports
├── app/
│   └── (admin)/
│       ├── error.tsx                   # Route-level error boundary
│       ├── layout.tsx                  # Admin layout
│       └── admin/
│           ├── dashboard/
│           │   ├── page.tsx            # Uses PageErrorBoundary
│           │   └── _components/
│           │       └── live-activity.tsx  # Uses ComponentErrorBoundary
│           ├── queues/
│           │   └── _components/
│           │       └── queues-shell.tsx   # Uses ComponentErrorBoundary
│           └── ...
```

## Implementation Status

### Completed
- ✅ Base ErrorBoundary component
- ✅ PageErrorBoundary
- ✅ ComponentErrorBoundary
- ✅ AsyncErrorBoundary
- ✅ Error tracking utility (trackError)
- ✅ useErrorHandler hook
- ✅ withErrorBoundary HOC
- ✅ CollapsibleErrorDetails
- ✅ Admin Shell integration
- ✅ Dashboard page integration
- ✅ Queue tabs integration
- ✅ Live activity component integration
- ✅ Route-level error.tsx update

### Recommended Next Steps
1. Wrap remaining page components dengan PageErrorBoundary
2. Add error boundaries ke heavy components (tables, charts, forms)
3. Integrate dengan Sentry/LogRocket untuk production error tracking
4. Add error analytics dashboard
5. Implement error recovery strategies

## TypeScript Types

```tsx
interface ErrorContext {
  component?: string;
  page?: string;
  action?: string;
  userId?: string;
  [key: string]: unknown;
}

interface ErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode | ((props: { error: Error; reset: () => void }) => ReactNode);
  onError?: (error: Error, errorInfo: ErrorInfo) => void;
  context?: ErrorContext;
}
```

## Testing

Test error boundaries dengan sengaja throw error:

```tsx
function BuggyComponent() {
  throw new Error("Test error");
}

<ComponentErrorBoundary componentName="Test">
  <BuggyComponent />
</ComponentErrorBoundary>
```

## Debug Mode

Development mode menampilkan:
- Error message
- Stack trace (truncated)
- Component stack
- Full error details (CollapsibleErrorDetails)

Production mode hanya menampilkan:
- User-friendly error message
- Retry button
- Error digest (if available)

## Performance

- Error boundaries tidak mempengaruhi performance saat tidak ada error
- Minimal re-renders dengan proper state management
- Lazy error tracking untuk production

## Browser Support

Support semua modern browsers:
- Chrome/Edge (latest)
- Firefox (latest)
- Safari (latest)

## Migration Guide

### From error-state.tsx
```tsx
// Before
<ErrorState title="Gagal memuat" onRetry={retry} />

// After
<ComponentErrorBoundary componentName="Section">
  <DataSection />
</ComponentErrorBoundary>
```

### From manual try-catch
```tsx
// Before
try {
  await fetchData();
} catch (error) {
  setError(error);
}

// After
<AsyncErrorBoundary asyncFn={fetchData}>
  <DataDisplay />
</AsyncErrorBoundary>
```

## Support

Untuk pertanyaan atau issue terkait error boundary system:
1. Check console logs untuk error details
2. Review component stack trace
3. Test di development mode untuk full error info
4. Update context untuk better debugging

## License

Internal use only - OpenClaw Agency OS
