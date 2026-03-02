/**
 * FormatPathResolver — централизованная утилита разрешения путей для XML dump и EDT форматов.
 *
 * XML dump: ConfigDumpInfo.xml + Configuration.xml, пути вида <Root>/Catalogs/Name.xml или <Root>/Catalogs/Name/Name.xml
 * EDT:      Configuration.mdo, пути вида <Root>/Catalogs/Name/Name.mdo
 */

import * as path from "path";
import * as fs from "fs";

export type ConfigFormat = 'xml' | 'edt';

/**
 * Получить путь к файлу объекта метаданных (.xml или .mdo).
 *
 * @param objectPath  Путь к каталогу объекта (как хранится в TreeItem.path).
 *   XML:  E:/dump/Catalogs/Номенклатура
 *   EDT:  E:/EDT/proj/src/Catalogs/Номенклатура
 * @param configType  Формат конфигурации
 * @param isConfiguration  Является ли объект самой конфигурацией (корневой узел)
 */
export function getObjectFilePath(objectPath: string, configType: ConfigFormat, isConfiguration = false): string {
    if (configType === 'xml') {
        if (isConfiguration) {
            return path.join(objectPath, 'Configuration.xml');
        }
        return objectPath + '.xml';
    }
    // EDT
    if (isConfiguration) {
        return path.join(objectPath, 'Configuration', 'Configuration.mdo');
    }
    const objectName = path.basename(objectPath);
    return path.join(objectPath, objectName + '.mdo');
}

/**
 * Получить путь к файлу формы (Form.xml / Form.form).
 *
 * @param formPath  Путь к каталогу формы (TreeItem.path).
 *   XML:  E:/dump/Catalogs/Номенклатура/Forms/ФормаЭлемента
 *   EDT:  E:/EDT/proj/src/Catalogs/Номенклатура/Forms/ФормаЭлемента
 */
export function getFormFilePath(formPath: string, configType: ConfigFormat): string {
    if (configType === 'xml') {
        return path.join(formPath, 'Ext', 'Form.xml');
    }
    return path.join(formPath, 'Form.form');
}

/**
 * Получить путь к файлу модуля.
 *
 * @param objectPath  Путь к каталогу объекта
 * @param moduleType  Тип модуля (ObjectModule, ManagerModule, Module, etc.)
 * @param configType  Формат конфигурации
 */
export function getModulePath(objectPath: string, moduleType: string, configType: ConfigFormat): string {
    if (configType === 'xml') {
        return path.join(objectPath, 'Ext', moduleType + '.bsl');
    }
    return path.join(objectPath, moduleType + '.bsl');
}

/**
 * Получить путь к модулю формы.
 */
export function getFormModulePath(formPath: string, configType: ConfigFormat): string {
    if (configType === 'xml') {
        return path.join(formPath, 'Ext', 'Form', 'Module.bsl');
    }
    return path.join(formPath, 'Module.bsl');
}

/**
 * Получить путь к модулю конфигурации (приложения, сеанса, внешнего соединения).
 *
 * @param configRoot  Корень конфигурации (TreeItem.path для isConfiguration=true)
 * @param moduleType  Имя модуля (ManagedApplicationModule, SessionModule, ExternalConnectionModule)
 */
export function getConfigModulePath(configRoot: string, moduleType: string, configType: ConfigFormat): string {
    if (configType === 'xml') {
        return path.join(configRoot, 'Ext', moduleType + '.bsl');
    }
    return path.join(configRoot, 'Configuration', moduleType + '.bsl');
}

/**
 * Получить путь к файлу DCS макета для отчета.
 *
 * @param reportPath  Путь к каталогу отчета
 * @param templateName  Имя макета (например, "ОсновнаяСхема")
 * @param configType  Формат конфигурации
 */
export function getDcsTemplatePath(reportPath: string, templateName: string, configType: ConfigFormat): string {
    if (configType === 'xml') {
        return path.join(reportPath, 'Templates', templateName, 'Ext', 'Template.xml');
    }
    return path.join(reportPath, 'Templates', templateName, 'Template.dcs');
}

/**
 * Получить путь к Predefined.xml.
 * Для EDT возвращает null — предопределённые данные хранятся внутри .mdo.
 */
export function getPredefinedFilePath(objectPath: string, configType: ConfigFormat): string | null {
    if (configType === 'xml') {
        return path.join(objectPath, 'Ext', 'Predefined.xml');
    }
    return null;
}

/**
 * Вычислить корень конфигурации из пути объекта.
 *
 * @param objectPath  Путь к каталогу объекта
 * @param configType  Формат конфигурации
 *
 * XML: E:/dump/Catalogs/Номенклатура → E:/dump
 * EDT: E:/EDT/proj/src/Catalogs/Номенклатура → E:/EDT/proj/src
 *
 * Стратегия: поднимаемся по пути до каталога, содержащего известные подкаталоги типов.
 */
export function getConfigRoot(objectPath: string, configType: ConfigFormat): string {
    const KNOWN_TYPE_DIRS = new Set([
        "Catalogs", "Documents", "Enums", "Reports", "DataProcessors",
        "ChartsOfCharacteristicTypes", "ChartsOfAccounts", "ChartsOfCalculationTypes",
        "InformationRegisters", "AccumulationRegisters", "AccountingRegisters",
        "CalculationRegisters", "BusinessProcesses", "Tasks", "Constants",
        "CommonModules", "CommonForms", "ExchangePlans", "DefinedTypes",
        "CommonCommands", "CommonTemplates", "CommonPictures", "Subsystems",
        "Roles", "SessionParameters", "Sequences", "DocumentNumerators",
        "DocumentJournals", "WebServices", "HTTPServices", "FilterCriteria",
        "FunctionalOptions", "FunctionalOptionsParameters", "SettingsStorages",
        "EventSubscriptions", "ScheduledJobs", "CommonAttributes", "CommandGroups",
        "WSReferences", "Styles", "StyleItems", "ExternalDataSources",
        "Configuration",
    ]);

    let current = path.normalize(objectPath);
    // Поднимаемся не более 10 уровней
    for (let i = 0; i < 10; i++) {
        try {
            const entries = fs.readdirSync(current, { withFileTypes: true });
            const hasTypeDirs = entries.some(e => e.isDirectory() && KNOWN_TYPE_DIRS.has(e.name));
            if (hasTypeDirs) {
                return current;
            }
        } catch {
            // ignore
        }
        const parent = path.dirname(current);
        if (parent === current) break;
        current = parent;
    }

    // Fallback — поднимаемся на 2 уровня от объекта (TypeDir/ObjectName)
    return path.dirname(path.dirname(objectPath));
}

/**
 * Получить путь к XML/mdo файлу владельца формы (объект, которому принадлежит форма).
 *
 * @param formPath  Путь к каталогу формы
 *   XML:  E:/dump/Catalogs/Номенклатура/Forms/ФормаЭлемента
 *   EDT:  E:/EDT/proj/src/Catalogs/Номенклатура/Forms/ФормаЭлемента
 * @param configType  Формат конфигурации
 *
 * Для общих форм (CommonForms) — путь к самой общей форме (.xml/.mdo).
 */
export function getFormOwnerFilePath(formPath: string, configType: ConfigFormat): string {
    const isCommonForm = formPath.includes('/CommonForms/') || formPath.includes('\\CommonForms\\');

    if (isCommonForm) {
        // CommonForms/ИмяФормы → файл самой формы
        if (configType === 'xml') {
            return formPath + '.xml';
        }
        const name = path.basename(formPath);
        return path.join(formPath, name + '.mdo');
    }

    // Для обычных форм: Catalogs/Name/Forms/FormName → Catalogs/Name
    const parts = formPath.split(/[/\\]/);
    const formsIdx = parts.lastIndexOf('Forms');
    if (formsIdx >= 1) {
        const ownerDir = parts.slice(0, formsIdx).join(path.sep);
        if (configType === 'xml') {
            return ownerDir + '.xml';
        }
        const ownerName = path.basename(ownerDir);
        return path.join(ownerDir, ownerName + '.mdo');
    }

    // Fallback
    if (configType === 'xml') {
        return path.dirname(path.dirname(formPath)) + '.xml';
    }
    const ownerDir = path.dirname(path.dirname(formPath));
    const ownerName = path.basename(ownerDir);
    return path.join(ownerDir, ownerName + '.mdo');
}

/**
 * Получить корень конфигурации из пути формы (для сканирования метаданных).
 *
 * @param formPath  Путь к каталогу формы
 * @param configType  Формат конфигурации
 *
 * XML:  E:/dump/Catalogs/Номенклатура/Forms/ФормаЭлемента → E:/dump
 * EDT:  E:/EDT/proj/src/Catalogs/Номенклатура/Forms/ФормаЭлемента → E:/EDT/proj/src
 */
export function getConfigRootFromFormPath(formPath: string, configType: ConfigFormat): string {
    const isCommonForm = formPath.includes('/CommonForms/') || formPath.includes('\\CommonForms\\');
    const parts = formPath.split(/[/\\]/);

    if (isCommonForm) {
        const idx = parts.lastIndexOf('CommonForms');
        if (idx >= 1) {
            return parts.slice(0, idx).join(path.sep);
        }
    }

    // Обычная форма: .../TypeDir/ObjectName/Forms/FormName
    // Корень — на 4 уровня выше (TypeDir/../..)
    const formsIdx = parts.lastIndexOf('Forms');
    if (formsIdx >= 2) {
        return parts.slice(0, formsIdx - 1).join(path.sep);
    }

    return getConfigRoot(formPath, configType);
}

/**
 * Определить формат конфигурации по пути к файлу.
 */
export function detectFormatByPath(filePath: string): ConfigFormat {
    if (filePath.endsWith('.mdo') || filePath.endsWith('.form') || filePath.endsWith('.dcs')) {
        return 'edt';
    }
    return 'xml';
}
