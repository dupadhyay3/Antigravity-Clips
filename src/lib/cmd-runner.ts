import { execFile } from 'child_process';

/**
 * Secures execution of external binary command files.
 * Uses execFile to bypass shell interpretation and avoid command injection.
 */
export function runBinary(binaryPath: string, args: string[], options = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const defaultOptions = {
      maxBuffer: 50 * 1024 * 1024, // 50MB buffer to handle large JSON outputs from yt-dlp
    };

    execFile(binaryPath, args, { ...defaultOptions, ...options }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(`Execution of ${binaryPath} failed: ${error.message}\nStderr: ${stderr}`));
        return;
      }
      resolve(stdout);
    });
  });
}
