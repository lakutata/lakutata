import { TypeORMError } from "./TypeORMError"

/**
 * Thrown when required driver's package is not installed.
 */
export class DriverPackageNotInstalledError extends TypeORMError {
    /**
     * @param driverName
     * @param packageName
     * @param cause the error loading the package: it may be installed and fail to load (its native addon, an
     * executable it is not compiled into)
     */
    constructor(driverName: string, packageName: string, cause?: unknown) {
        super(
            `${driverName} package has not been found installed. Please run "npm install ${packageName}".`,
        )
        if (cause !== undefined)
            Object.defineProperty(this, "cause", {
                value: cause,
                writable: true,
                configurable: true,
            })
    }
}
