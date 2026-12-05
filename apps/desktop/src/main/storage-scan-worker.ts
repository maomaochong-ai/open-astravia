import { parentPort, workerData } from "node:worker_threads";
import { type StorageScanInput, scanStorage } from "./storage/storage-scanner.js";

if (!parentPort) throw new Error("Storage scan requires a worker port");
parentPort.postMessage(scanStorage(workerData as StorageScanInput));
