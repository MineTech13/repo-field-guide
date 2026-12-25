using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using Newtonsoft.Json;

namespace RepoFieldGuide.Companion
{
    /// <summary>
    /// The names of everything installed that can turn up (monsters, valuables, maps, mods
    /// included), for the website's bingo rules editor. It's a catalogue from the spawn pools,
    /// never what spawned in this level. Built on the game thread, and only when asked.
    /// </summary>
    internal static class Content
    {
        private static volatile bool wanted;
        private static volatile string json;
        /// <summary>Monsters are only known inside a level, so keep the last full list.</summary>
        private static List<object> monsters = new List<object>();

        /// <summary>Server thread: ask the game thread for a fresh list and wait briefly for it.</summary>
        public static string Request()
        {
            json = null;
            wanted = true;
            for (int i = 0; i < 100 && json == null; i++) Thread.Sleep(30);
            return json;
        }

        /// <summary>Game thread, every frame.</summary>
        public static void Tick()
        {
            if (!wanted) return;
            wanted = false;
            try
            {
                json = JsonConvert.SerializeObject(new Dictionary<string, object>
                {
                    ["monsters"] = Monsters(),
                    ["valuables"] = Valuables(),
                    ["maps"] = Maps(),
                });
            }
            catch (Exception e)
            {
                Plugin.Log.LogWarning("Content list failed: " + e.Message);
            }
        }

        private static List<object> Monsters()
        {
            var director = EnemyDirector.instance;
            if (director == null) return monsters;
            var found = new Dictionary<string, object>();
            foreach (var pool in new[] { director.enemiesDifficulty1, director.enemiesDifficulty2, director.enemiesDifficulty3 })
            {
                if (pool == null) continue;
                foreach (var setup in pool.Where(s => s != null && s.spawnObjects != null))
                {
                    foreach (var prefab in setup.spawnObjects)
                    {
                        try
                        {
                            var go = prefab?.Prefab;
                            var parent = go != null ? go.GetComponentInChildren<EnemyParent>(true) : null;
                            if (parent == null || string.IsNullOrEmpty(parent.enemyName)) continue;
                            found[parent.enemyName] = new Dictionary<string, object>
                            {
                                ["name"] = parent.enemyName,
                                ["key"] = parent.enemyNameLocalized != null ? parent.enemyNameLocalized.name : null,
                            };
                        }
                        catch (Exception e)
                        {
                            Plugin.Log.LogDebug("Skipped an enemy in the content list: " + e.Message);
                        }
                    }
                }
            }
            if (found.Count > 0) monsters = found.Values.ToList();
            return monsters;
        }

        private static List<string> Valuables()
        {
            var names = new SortedSet<string>(StringComparer.OrdinalIgnoreCase);
            var run = RunManager.instance;
            if (run == null || run.levels == null) return names.ToList();
            foreach (var level in run.levels.Where(l => l != null && l.ValuablePresets != null))
            {
                foreach (var preset in level.ValuablePresets.Where(p => p != null))
                {
                    foreach (var size in new[] { preset.tiny, preset.small, preset.medium, preset.big, preset.wide, preset.tall, preset.veryTall })
                    {
                        if (size == null) continue;
                        foreach (var prefab in size)
                        {
                            var name = prefab?.PrefabName;
                            if (!string.IsNullOrEmpty(name)) names.Add(MapData.CleanName(name));
                        }
                    }
                }
            }
            return names.ToList();
        }

        private static List<string> Maps()
        {
            var run = RunManager.instance;
            if (run == null || run.levels == null) return new List<string>();
            return run.levels.Where(l => l != null && !string.IsNullOrEmpty(l.NarrativeName)).Select(l => l.NarrativeName).Distinct().ToList();
        }
    }
}
