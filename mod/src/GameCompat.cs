using System;
using System.Reflection;
using HarmonyLib;

namespace RepoFieldGuide.Companion
{
    /// <summary>
    /// Members that are newer than the reference assemblies CI builds against are read by name.
    /// A member that disappears in a game update just reads as null instead of crashing.
    /// </summary>
    internal static class GameCompat
    {
        public static object Member(object target, string name)
        {
            if (target == null) return null;
            var type = target.GetType();
            var field = AccessTools.Field(type, name);
            if (field != null) return field.GetValue(target);
            return AccessTools.Property(type, name)?.GetValue(target, null);
        }

        public static object Call(object target, string name)
        {
            if (target == null) return null;
            return AccessTools.Method(target.GetType(), name, Type.EmptyTypes)?.Invoke(target, null);
        }
    }
}
