import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    message: '',
  };

  public static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error.message || 'Unexpected rendering error',
    };
  }

  public componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('PhishGuard UI recovered from error:', error, info.componentStack);
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, message: '' });
  };

  public render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="error-fallback" role="alert">
          <h1>PhishGuard Prototype Recovered Safely</h1>
          <p>An unexpected UI error occurred: {this.state.message}</p>
          <button type="button" className="btn btn-primary" onClick={this.handleReset}>
            Reset Interface
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
